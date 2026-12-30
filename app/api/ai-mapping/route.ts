import { NextResponse } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { fail, guarded, withJson } from "@/lib/api";
import { aiClient, aiModel, answerJson, takeAiCall } from "@/lib/ai";

const LOAN_FIELDS = [
  { key: "name", label: "שם ההלוואה / מסלול / מספר הלוואה" },
  { key: "originalAmount", label: "סכום מקורי / קרן ראשונית" },
  { key: "currentBalance", label: "יתרה נוכחית / קרן לפירעון" },
  { key: "annualInterestRate", label: "ריבית שנתית ב-% (למשל: 4.5)" },
  { key: "monthlyInterestAmount", label: "סכום ריבית חודשי ב-₪ (לא אחוז — הסכום שמשולם)" },
  { key: "monthlyPayment", label: "תשלום חודשי כולל (קרן + ריבית)" },
  { key: "principalAmount", label: "קרן חודשית (החלק מהתשלום שמקטין את היתרה)" },
  { key: "paymentDate", label: "תאריך תשלום / מועד" },
  { key: "notes", label: "הערות / מסלול ריבית" },
];

const text = z.string().max(500);
const bodySchema = z.object({
  headers: z.array(text).min(1).max(60),
  sampleRows: z.array(z.array(text).max(60)).max(5),
});

/** Without an AI answer the person simply matches the columns by hand. */
const manual = (explanation: string) => NextResponse.json({ mapping: {}, confidence: 0, explanation });

export const POST = guarded((req, user) => withJson(req, user, { bytes: 300_000, objects: 100 }, async (json) => {
  const body = bodySchema.safeParse(json);
  if (!body.success) return fail("הבקשה לא תקינה", 400);
  const { headers, sampleRows } = body.data;

  const client = aiClient();
  if (!client) return manual("זיהוי אוטומטי לא מחובר, אפשר להתאים את העמודות ידנית");
  if (!(await takeAiCall(user.id))) return manual("הגעת למספר הניתוחים היומי, אפשר להתאים את העמודות ידנית");

  try {
    const sampleStr = sampleRows
      .slice(0, 5)
      .map((row, i) => `שורה ${i + 1}: ${row.map((v, j) => `${headers[j]}="${v}"`).join(", ")}`)
      .join("\n");

    const rowCount = sampleRows.length;

    const prompt = `אתה מומחה לניתוח קבצי Excel של הלוואות בנקאיות ישראליות.

קיבלתי קובץ עם ${rowCount} שורות נתונים ועמודות אלה:
${headers.map((h, i) => `${i + 1}. "${h}"`).join("\n")}

דוגמאות נתונים (${Math.min(5, rowCount)} שורות):
${sampleStr}

השדות האפשריים לזיהוי:
${LOAN_FIELDS.map((f) => `- ${f.key}: ${f.label}`).join("\n")}

הנחיות חשובות:
1. אם עמודת "ריבית" מכילה סכומים בשקלים (למשל 800, 1200) ולא אחוזים (למשל 4.5, 5.2) — מפה ל-monthlyInterestAmount ולא לannualInterestRate
2. אם הקובץ נראה כטבלת תשלומים (שורה לכל חודש עם תאריך + ריבית + קרן + יתרה) — הוא לוח סילוקין
3. זהה אם הריבית משתנה: השווה בין ערכי הריבית בשורות — אם הם שונים משמעותית בעקביות, זו ריבית משתנה
4. ריבית יורדת בהדרגה עם הזמן (בגלל ירידת יתרה) היא ריבית קבועה — לא משתנה!
5. ריבית משתנה היא כאשר שיעור הריבית (%) עצמו משתנה, לא רק הסכום

החזר JSON בלבד (ללא markdown):
{
  "mapping": {
    "name": "שם עמודה מקורית או null",
    "originalAmount": "שם עמודה מקורית או null",
    "currentBalance": "שם עמודה מקורית או null",
    "annualInterestRate": "שם עמודה מקורית או null",
    "monthlyInterestAmount": "שם עמודה מקורית או null",
    "monthlyPayment": "שם עמודה מקורית או null",
    "principalAmount": "שם עמודה מקורית או null",
    "paymentDate": "שם עמודה מקורית או null",
    "notes": "שם עמודה מקורית או null"
  },
  "confidence": 0.9,
  "explanation": "הסבר קצר בעברית על המיפוי ועל סוג הנתונים שזוהה",
  "isAmortizationTable": false,
  "hasVariableRate": false,
  "variableRateNote": "הסבר על סוג הריבית שזוהה (אם רלוונטי)"
}`;

    const result = answerJson(
      await client.messages.create({
        model: aiModel(),
        max_tokens: 4096,
        messages: [{ role: "user", content: prompt }],
      })
    );

    const mapping: Record<string, string> = {};
    for (const { key } of LOAN_FIELDS) {
      const column = (result.mapping as Record<string, unknown> | undefined)?.[key];
      if (typeof column === "string" && headers.includes(column)) mapping[key] = column;
    }
    return NextResponse.json({
      mapping,
      confidence: Math.min(1, Math.max(0, Number(result.confidence) || 0.5)),
      explanation: String(result.explanation ?? ""),
      isAmortizationTable: result.isAmortizationTable === true,
      hasVariableRate: result.hasVariableRate === true,
      variableRateNote: String(result.variableRateNote ?? ""),
    });
  } catch (err) {
    console.error("ai-mapping failed:", err instanceof Anthropic.APIError ? err.status : "bad answer");
    return manual("הזיהוי האוטומטי לא הצליח, אפשר להתאים את העמודות ידנית");
  }
}));
