import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { fail, guarded, withJson } from "@/lib/api";
import { aiClient, aiModel, answerJson, hasAiCall, takeAiCall } from "@/lib/ai";

const bodySchema = z.object({
  data: z.base64().min(1),
  mediaType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp"]),
});

const num = z.number().finite().min(0).max(1e10).nullish().transform((v) => v ?? undefined).catch(undefined);
const loanSchema = z.object({
  name: z.string().max(200).catch(""),
  originalAmount: num,
  currentBalance: num,
  annualInterestRate: num,
  monthlyPayment: num,
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  notes: z.string().max(2000).catch(""),
  rowsInDocument: z.number().int().min(0).catch(0),
  rows: z.array(z.array(z.union([z.string(), z.number(), z.null()])).max(8)).max(3000).catch([]),
});

const PROMPT = `המסמך הזה הוא מבנק ישראלי, ויש בו הלוואה אחת או יותר. העתק ממנו את כל ההלוואות ואת כל טבלאות התשלומים, במלואן.

כללים:
1. כל הלוואה או מסלול (פריים, קבועה, משתנה, צמודה) הם פריט נפרד ב-loans. עבור על כל העמודים, גם אם יש כמה טבלאות.
2. rows: שורה לכל תשלום בטבלה, לפי הסדר, בלי לדלג, לקצר, לסכם או לחשב. מבנה השורה: ["YYYY-MM-DD", תשלום כולל, קרן, ריבית בשקלים, יתרה, אחוז ריבית שנתי]. ערך שלא כתוב במסמך הוא null. שורות סה"כ לא נכנסות. טבלה שנמשכת לעמוד הבא היא אותה טבלה.
3. בריבית משתנה כתוב בכל שורה את אחוז הריבית שבתוקף באותו חודש. אם יש טבלה או טקסט נפרדים עם מועדי שינוי הריבית, השתמש בהם.
4. annualInterestRate: הריבית השנתית הכוללת הנוכחית. בפריים: ריבית הבסיס ועוד המרווח. לא המרווח לבד, ולא הריבית המתואמת.
5. currentBalance ו-monthlyPayment: לפי מה שכתוב במסמך. תשלומי ריבית בלבד בתחילת ההלוואה אינם התשלום הרגיל.
6. rowsInDocument: כמה שורות תשלום יש במסמך להלוואה הזאת, לפי ספירה או לפי מספור התשלומים שמודפס בו. ספור במסמך, לא ב-rows.
7. unread: רשימה קצרה בעברית של כל מה שלא הצלחת לקרוא או שאתה לא בטוח בו, עם מספר העמוד. אל תנחש מספר: כתוב null ורשום כאן.
8. אם אין טבלת תשלומים, rows היא רשימה ריקה.

החזר JSON בלבד, בלי רווחים מיותרים ובלי markdown:
{"loans":[{"name":"","originalAmount":0,"currentBalance":0,"annualInterestRate":0,"monthlyPayment":0,"startDate":"YYYY-MM-DD","notes":"בנק, מסלול","rowsInDocument":0,"rows":[["2026-01-10",0,0,0,0,0]]}],"unread":[]}`;

const TOO_LONG = "המסמך ארוך מדי לקריאה אחת, ולכן לא נקרא ממנו כלום. אפשר לחלק אותו לכמה קבצים, או להוריד מהבנק Excel";

const NO_CALLS = "הגעת למספר הניתוחים היומי. אפשר להמשיך מחר, או להוסיף ידנית";
// 10 MB of file is about 14 MB as text.
const FILE_BODY = { bytes: 14_500_000, objects: 1 };

export const POST = guarded(async (req, user) => {
  // Checked before the file is read, so a request that can't be answered costs nothing.
  const client = aiClient();
  if (!client) return NextResponse.json({ error: "NO_API_KEY" });
  if (!(await hasAiCall(user.id))) return fail(NO_CALLS, 429);
  return withJson(req, user, FILE_BODY, (json) => readFile(json, client, user.id));
});

async function readFile(json: unknown, client: Anthropic, userId: string): Promise<Response> {
  const body = bodySchema.safeParse(json);
  if (!body.success) return fail("הקובץ גדול מדי או לא נתמך. אפשר PDF או תמונה עד 10 מגה", 400);
  const { data, mediaType } = body.data;
  if (!(await takeAiCall(userId))) return fail(NO_CALLS, 429);

  const file: Anthropic.ContentBlockParam =
    mediaType === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: mediaType, data } }
      : { type: "image", source: { type: "base64", media_type: mediaType, data } };

  try {
    // Streaming, because copying a long table takes minutes.
    const message = await client.messages
      .stream({
        model: aiModel(),
        max_tokens: 64_000,
        messages: [{ role: "user", content: [file, { type: "text", text: PROMPT }] }],
      })
      .finalMessage();
    // A cut answer is never used in part.
    if (message.stop_reason === "max_tokens") return fail(TOO_LONG, 422);
    if (message.stop_reason !== "end_turn") return fail("המסמך לא נקרא. אפשר לנסות שוב או להוסיף ידנית", 502);
    const result = answerJson(message);
    const found = Array.isArray(result.loans) ? result.loans : [];
    const loans = found.map((l) => loanSchema.safeParse(l)).flatMap((r) => (r.success ? [r.data] : []));
    const unread = (Array.isArray(result.unread) ? result.unread : []).slice(0, 30).map((u) => String(u).slice(0, 300));
    if (loans.length < found.length) unread.push(`${found.length - loans.length} הלוואות במסמך לא נקראו`);
    return NextResponse.json({ loans, unread });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return NextResponse.json({ error: "NO_API_KEY" });
    if (err instanceof Anthropic.APIError && (err.status === 529 || err.status === 429)) return NextResponse.json({ error: "OVERLOADED" });
    console.error("ai-pdf-extract failed:", err instanceof Anthropic.APIError ? err.status : "bad answer");
    return fail("לא הצלחתי לקרוא את המסמך. אפשר לנסות שוב או להוסיף ידנית", 502);
  }
}
