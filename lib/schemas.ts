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
});

const loansSchema = z
  .array(loan)
  .max(200)
  .refine((ls) => new Set(ls.map((l) => l.id)).size === ls.length, "duplicate ids");

/** Returns clean loans, or null when the data is not a valid list of loans. */
export function parseLoans(value: unknown): Loan[] | null {
  const r = loansSchema.safeParse(value);
  return r.success ? (r.data as Loan[]) : null;
}
