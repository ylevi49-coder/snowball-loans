import { z } from "zod";
import type { Loan } from "@/types";

const money = z.number().finite().min(0).max(1e10);
const rate = z.number().finite().min(0).max(100);
const optNum = z.number().finite().nullish().transform((v) => v ?? undefined);

const loan = z.object({
  id: z.string().min(1).max(100),
  name: z.string().max(200),
  originalAmount: money,
  currentBalance: money,
  annualInterestRate: rate,
  monthlyPayment: money,
  status: z.enum(["active", "paid", "frozen", "grace"]),
  priority: z.number().finite(),
  startDate: z.string().max(30),
  notes: z.string().max(2000).optional(),
  rateType: z.enum(["fixed", "variable", "prime", "cpi"]).optional(),
  rateMin: optNum,
  rateMax: optNum,
  rateAvg: optNum,
  importedSchedule: z
    .array(
      z.object({
        date: z.string().max(40).optional(),
        payment: optNum,
        principal: optNum,
        interest: optNum,
        balance: optNum,
        annualRate: optNum,
      })
    )
    .max(1200)
    .optional(),
  useSchedule: z.boolean().optional(),
  balanceDate: z.string().max(30).optional(),
  ownBalance: money.optional(),
  graceEnd: z.string().max(30).optional(),
  gracePays: z.enum(["interest", "nothing"]).optional(),
  prepayFee: money.optional(),
  prepayPercent: rate.optional(),
  prepayMinPercent: rate.optional(),
});

export const MAX_LOANS = 200;
const loansSchema = z
  .array(loan)
  .max(MAX_LOANS)
  .refine((ls) => new Set(ls.map((l) => l.id)).size === ls.length, "duplicate ids");

const FIELDS: Record<string, string> = {
  name: "השם ארוך מדי (עד 200 תווים)",
  notes: "ההערות ארוכות מדי (עד 2,000 תווים)",
  originalAmount: "הסכום המקורי צריך להיות מספר חיובי, עד 10 מיליארד",
  currentBalance: "היתרה צריכה להיות מספר חיובי, עד 10 מיליארד",
  annualInterestRate: "הריבית צריכה להיות בין 0 ל-100 אחוז",
  prepayFee: "העמלה הקבועה צריכה להיות מספר חיובי",
  prepayPercent: "העמלה באחוזים צריכה להיות בין 0 ל-100",
  prepayMinPercent: "המינימום לפירעון צריך להיות בין 0 ל-100 אחוז",
  graceEnd: "התאריך של סיום הגרייס לא תקין",
  monthlyPayment: "התשלום החודשי צריך להיות מספר חיובי, עד 10 מיליארד",
};

/** What is wrong with one loan, in words for the person. null when it can be saved. */
export function loanProblem(value: Loan): string | null {
  const r = loan.safeParse(value);
  return r.success ? null : FIELDS[String(r.error.issues[0].path[0])] ?? "אחד הנתונים לא תקין";
}

/** The first loan in a list that can't be saved, with its name. */
export function listProblem(loans: Loan[]): string | null {
  if (loans.length > MAX_LOANS) return `אפשר לשמור עד ${MAX_LOANS} הלוואות, ויש כאן ${loans.length}`;
  for (const l of loans) {
    const p = loanProblem(l);
    if (p) return `${String(l?.name ?? "הלוואה בלי שם").slice(0, 60)}: ${p}`;
  }
  return null;
}

/** Returns clean loans, or null when the data is not a valid list of loans. */
export function parseLoans(value: unknown): Loan[] | null {
  const r = loansSchema.safeParse(value);
  return r.success ? (r.data as Loan[]) : null;
}
