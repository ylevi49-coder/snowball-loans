import type { Loan } from "@/types";

export function calcMonthlyInterest(balance: number, annualRate: number): number {
  return (balance * annualRate) / 100 / 12;
}

export const MAX_MONTHS = 600;
export const NEVER = 999;

/** Pays one loan alone to the end. finished is false when the payment does not cover the interest. */
function payAlone(loan: Loan): { months: number; interest: number; finished: boolean } {
  let balance = loan.currentBalance;
  let interest = 0;
  let months = 0;
  while (balance > 0.005 && months < MAX_MONTHS) {
    const i = calcMonthlyInterest(balance, loan.annualInterestRate);
    if (loan.monthlyPayment <= i) return { months: 0, interest: 0, finished: false };
    interest += i;
    balance = balance + i - Math.min(loan.monthlyPayment, balance + i);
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
