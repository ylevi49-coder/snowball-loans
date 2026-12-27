import type { Loan } from "@/types";
import { dueIn, termsOf } from "./schedule";

export function calcMonthlyInterest(balance: number, annualRate: number): number {
  return (balance * annualRate) / 100 / 12;
}

export const MAX_MONTHS = 600;
export const NEVER = 999;

/** Pays one loan alone to the end. finished is false when the payment does not cover the interest. */
function payAlone(loan: Loan): { months: number; interest: number; finished: boolean } {
  const terms = termsOf(loan);
  let balance = loan.currentBalance;
  let interest = 0;
  let months = 0;
  while (balance > 0.005 && months < MAX_MONTHS) {
    const t = terms(months + 1);
    const due = dueIn(t, balance);
    // With a fixed payment that doesn't cover the interest it never ends. A bank table can have such months.
    if (due.own <= due.interest && !loan.useSchedule) return { months: 0, interest: 0, finished: false };
    interest += due.interest;
    balance = balance + due.interest - due.own;
    months++;
  }
  return { months, interest, finished: balance <= 0.005 };
}

export function calcRemainingMonths(loan: Loan): number {
  const r = payAlone(loan);
  return r.finished ? r.months : NEVER;
}

/** Interest still to be paid, or null when the loan never ends at this payment. */
export function calcTotalInterest(loan: Loan): number | null {
  const r = payAlone(loan);
  return r.finished ? r.interest : null;
}

export function totalDebt(loans: Loan[]): number {
  return loans.filter((l) => l.status === "active").reduce((s, l) => s + l.currentBalance, 0);
}

export function totalMonthlyPayment(loans: Loan[]): number {
  return loans.filter((l) => l.status === "active").reduce((s, l) => s + l.monthlyPayment, 0);
}
