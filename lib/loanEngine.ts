import type { Assumptions, Loan } from "@/types";
import { monthlyShare } from "./schedule";
import { asOpen, inPlan, runBaselineSimulation } from "./snowballEngine";

export const NEVER = 9999;

/** One loan paid alone to the end, by the same calculation as the plan. null when it never ends at this payment. */
export function payAlone(loan: Loan, start?: string, assume?: Assumptions): { months: number; interest: number } | null {
  if (loan.currentBalance <= 0) return { months: 0, interest: 0 };
  const plan = runBaselineSimulation([asOpen(loan)], start, assume);
  return plan.unpaidLoans.length > 0 ? null : { months: plan.totalMonths, interest: plan.loanResults[0].totalInterest };
}

export const calcRemainingMonths = (loan: Loan, start?: string, assume?: Assumptions): number => payAlone(loan, start, assume)?.months ?? NEVER;

/** Interest still to be paid, or null when the loan never ends at this payment. */
export const calcTotalInterest = (loan: Loan): number | null => payAlone(loan)?.interest ?? null;

/** Everything that is still owed. A loan in grace or frozen is a debt too. */
export function totalDebt(loans: Loan[]): number {
  return loans.filter((l) => l.status !== "paid").reduce((s, l) => s + l.currentBalance, 0);
}

export function totalMonthlyPayment(loans: Loan[]): number {
  return loans.filter(inPlan).reduce((s, l) => s + monthlyShare(l), 0);
}
