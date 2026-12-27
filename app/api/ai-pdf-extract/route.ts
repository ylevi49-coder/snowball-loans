import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { fail, guarded, readJson } from "@/lib/api";
import { aiClient, aiModel, answerJson, takeAiCall } from "@/lib/ai";

const bodySchema = z.object({
  data: z.base64().min(1),
  mediaType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/gif", "image/webp"]),
});

const num = (max: number) => z.coerce.number().finite().min(0).max(max).catch(0);
const loanSchema = z.object({
  name: z.string().max(200).catch(""),
  originalAmount: num(1e10),
  currentBalance: num(1e10),
  annualInterestRate: num(100),
  monthlyPayment: num(1e10),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined),
  notes: z.string().max(2000).catch(""),
});

const PROMPT = `נתח את המסמך הזה ומצא את פרטי ההלוואות. קרא בעיון את כל הנתונים.

חוקים קריטיים לחילוץ הנתונים:

1. **annualInterestRate** = הריבית השנתית הכוללת בפועל (לא רק המרווח ולא ריבית הבסיס לבד).
   - בהלוואת פריים: חבר ריבית בסיס + מרווח. לדוגמה: פריים 6% + מרווח 6.05% = 12.05%
   - חפש "אחוז ריבית כולל" או "שיעור הריבית" הכולל.
   - אל תשתמש ב"מרווח ריבית" לבד ואל תשתמש ב"ריבית מתואמת".

2. **monthlyPayment** = התשלום החודשי הקבוע הרגיל של הלוואת שפיצר (קרן + ריבית יחד).
   - חפש "תשלומי קרן ורבית" או "לוח סילוקין" — קח את הסכום הממוצע/טיפוסי של התשלומים שמופיעים לרוב.
   - אל תיקח תשלומי ריבית בלבד מהחודשים הראשונים (לפני תחילת הקרן).
   - בהלוואות פריים: התשלום משתנה עם הריבית — קח את הסכום האחרון הידוע.

3. **currentBalance** = היתרה הנוכחית לפרעון (לא הסכום המקורי אם ההלוואה כבר פעילה).
   - אם זה לוח סילוקין חדש — הסכום המקורי = היתרה.
   - אם יש "יתרה לפרעון" לתאריך מסוים — קח אותה.

4. **originalAmount** = סכום ההלוואה המקורי.

5. **startDate** = תאריך מתן ההלוואה בפורמט YYYY-MM-DD.

6. **name** = שם ברור לפי סוג הריבית ושיטת הפרעון. לדוגמה: "הלוואת פריים - שפיצר".

החזר JSON בלבד (ללא markdown):
{
  "loans": [
    {
      "name": "שם ההלוואה",
      "originalAmount": 0,
      "currentBalance": 0,
      "annualInterestRate": 0,
      "monthlyPayment": 0,
      "startDate": "YYYY-MM-DD",
      "notes": "פרטים נוספים כגון: בנק, סניף, מסלול, מספר תשלומים"
    }
  ],
  "confidence": 0.9,
  "summary": "תיאור קצר של מה שנמצא"
}`;

export const POST = guarded(async (req, user) => {
  // 10 MB of file is about 14 MB as text.
  const body = bodySchema.safeParse(await readJson(req, 14_500_000));
  if (!body.success) return fail("הקובץ גדול מדי או לא נתמך. אפשר PDF או תמונה עד 10 מגה", 400);
  const { data, mediaType } = body.data;

  const client = aiClient();
  if (!client) return NextResponse.json({ error: "NO_API_KEY" });
  if (!takeAiCall(user.id)) return fail("הגעת למספר הניתוחים היומי. אפשר להמשיך מחר, או להוסיף ידנית", 429);

  const file: Anthropic.ContentBlockParam =
    mediaType === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: mediaType, data } }
      : { type: "image", source: { type: "base64", media_type: mediaType, data } };

  try {
    const result = answerJson(
      await client.messages.create({
        model: aiModel(),
        max_tokens: 8192,
        messages: [{ role: "user", content: [file, { type: "text", text: PROMPT }] }],
      })
    );
    const loans = (Array.isArray(result.loans) ? result.loans : [])
      .map((l) => loanSchema.safeParse(l))
      .flatMap((r) => (r.success ? [r.data] : []));
    return NextResponse.json({
      loans,
      confidence: Math.min(1, Math.max(0, Number(result.confidence) || 0.5)),
      summary: String(result.summary ?? ""),
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return NextResponse.json({ error: "NO_API_KEY" });
    if (err instanceof Anthropic.APIError && (err.status === 529 || err.status === 429)) return NextResponse.json({ error: "OVERLOADED" });
    console.error("ai-pdf-extract failed:", err instanceof Anthropic.APIError ? err.status : "bad answer");
    return fail("לא הצלחתי לקרוא את המסמך. אפשר לנסות שוב או להוסיף ידנית", 502);
  }
});
