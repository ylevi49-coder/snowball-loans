"use client";
import type { Loan, LoanStatus, RateType } from "@/types";
import { Field, numberInput } from "./ui/field";

/** The optional terms of a loan as they are typed. An empty field is not counted anywhere. */
export interface TermsForm { rateType: string; graceEnd: string; gracePays: "interest" | "nothing"; prepayFee: string; prepayPercent: string; prepayMinPercent: string }

const text = (n?: number) => (n === undefined ? "" : String(n));
const number = (s: string) => (s.trim() === "" ? undefined : Number(s));

export const termsForm = (l?: Loan | null): TermsForm => ({
  rateType: l?.rateType ?? "", graceEnd: l?.graceEnd ?? "", gracePays: l?.gracePays ?? "interest",
  prepayFee: text(l?.prepayFee), prepayPercent: text(l?.prepayPercent), prepayMinPercent: text(l?.prepayMinPercent),
});

export const termsOfForm = (f: TermsForm, status: LoanStatus): Partial<Loan> => ({
  rateType: (f.rateType || undefined) as RateType | undefined,
  graceEnd: status === "grace" ? f.graceEnd || undefined : undefined,
  gracePays: status === "grace" ? f.gracePays : undefined,
  prepayFee: number(f.prepayFee), prepayPercent: number(f.prepayPercent), prepayMinPercent: number(f.prepayMinPercent),
});

interface Props { form: TermsForm; status: LoanStatus; hasTable: boolean; onChange: (form: TermsForm) => void }

/** When the grace period ends. Shown only for a loan in grace. */
export function GraceFields({ form, status, hasTable, onChange }: Props) {
  if (status !== "grace") return null;
  if (hasTable) return <p className="text-sm text-slate-600">הגרייס כבר כתוב בטבלה של הבנק. כדי שהחישוב ילך לפיה, בוחרים בסטטוס &quot;פעיל&quot;.</p>;
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
      <Field label="התשלום המלא הראשון אחרי הגרייס" help="עם תאריך, ההלוואה נכנסת לתוכנית. בלי תאריך היא רק נספרת בחוב.">
        {(p) => <input {...p} type="date" value={form.graceEnd} onChange={(e) => onChange({ ...form, graceEnd: e.target.value })} />}
      </Field>
      <Field label="מה משלמים בגרייס" help={form.gracePays === "nothing" ? "הריבית מצטרפת לחוב, והוא גדל עד סוף הגרייס. בתשלום החודשי מקלידים את התשלום שאחרי הגרייס." : "החוב לא יורד בגרייס. בתשלום החודשי מקלידים את התשלום שאחרי הגרייס."}>
        {(p) => (
          <select {...p} value={form.gracePays} onChange={(e) => onChange({ ...form, gracePays: e.target.value as TermsForm["gracePays"] })}>
            <option value="interest">רק ריבית</option>
            <option value="nothing">כלום</option>
          </select>
        )}
      </Field>
    </div>
  );
}

/** Kind of interest, and what the bank asks for an early payment. */
export function MoreTerms({ form, onChange }: Props) {
  const filled = [form.rateType, form.prepayFee, form.prepayPercent, form.prepayMinPercent].some(Boolean);
  const input = (key: "prepayFee" | "prepayPercent" | "prepayMinPercent", label: string, help: string, max?: number) => (
    <Field label={label} help={help}>{(p) => <input {...p} {...numberInput} max={max} value={form[key]} onChange={(e) => onChange({ ...form, [key]: e.target.value })} />}</Field>
  );
  return (
    <details className="rounded-xl border border-slate-200 px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium text-slate-700">סוג הריבית ועמלות פירעון מוקדם (לא חובה){filled && <span className="text-blue-700"> · מולא</span>}</summary>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
        <Field label="סוג הריבית" help="משמש רק כשבודקים מה יקרה אם הפריים או המדד ישתנו.">
          {(p) => (
            <select {...p} value={form.rateType} onChange={(e) => onChange({ ...form, rateType: e.target.value })}>
              <option value="">לא יודע</option>
              <option value="fixed">קבועה</option>
              <option value="prime">פריים</option>
              <option value="cpi">צמודה למדד</option>
              <option value="variable">משתנה אחרת</option>
            </select>
          )}
        </Field>
        {input("prepayFee", "עמלה קבועה לכל פירעון מוקדם (₪)", "לפי בנק ישראל, עד 60 ₪.")}
        {input("prepayPercent", "עמלה באחוזים מהסכום שפורעים (%)", "לפי בנק ישראל, עד 0.1% אם מודיעים פחות מ-10 ימים מראש. לפעמים יש גם עמלת היוון, ואת הסכום שלה שואלים בבנק.", 100)}
        {input("prepayMinPercent", "הסכום הקטן ביותר לפירעון (% מהיתרה)", "בהלוואה שאינה לדיור הבנק רשאי לדרוש 10%. במשכנתא זה כתוב בחוזה.", 100)}
      </div>
    </details>
  );
}
