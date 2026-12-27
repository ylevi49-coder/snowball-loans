import type { Loan } from "@/types";
import { atToday, balanceSince, graceKnown, monthlyShare, scheduleOf } from "./schedule";
import { addMonths, monthsApart, today, wholeMonths } from "./utils";

/**
 * A loan after the person changed its numbers. The balance can be from an older day, and is moved on to today.
 * A new balance alone keeps the bank's table with its changing rates: that is what an extra payment does.
 * A new rate or payment means that the table no longer holds.
 */
export function withNumbers(loan: Loan, numbers: { currentBalance: number; annualInterestRate: number; monthlyPayment: number }, day = today()): Loan {
  const { currentBalance, annualInterestRate, monthlyPayment } = numbers;
  const sameTerms = annualInterestRate === loan.annualInterestRate && monthlyPayment === loan.monthlyPayment;
  const sameBalance = currentBalance === loan.currentBalance && day === today();
  if (scheduleOf(loan) && sameTerms) return sameBalance ? loan : atToday({ ...loan, ownBalance: currentBalance, balanceDate: day });
  // Outside the table there are only monthly payments, so one for a quarter is divided.
  const share = scheduleOf(loan) && loan.monthlyPayment > 0 ? monthlyShare(loan) / loan.monthlyPayment : 1;
  const payment = Math.round(monthlyPayment * share * 100) / 100;
  const passed = wholeMonths(day, today());
  const next = { ...loan, annualInterestRate, monthlyPayment: payment };
  return {
    ...next,
    ...(loan.importedSchedule ? { useSchedule: false, ownBalance: undefined } : {}),
    currentBalance: balanceSince(next, currentBalance, day, passed),
    balanceDate: sameBalance && loan.balanceDate ? loan.balanceDate : addMonths(day, passed),
  };
}

/** A typed balance stays as it was while the payments go on. Returns the loan as it should be by now, or null when it is up to date. */
export function movedOn(loan: Loan): Loan | null {
  if (scheduleOf(loan) || !(loan.status === "active" || graceKnown(loan)) || !loan.balanceDate || loan.currentBalance <= 0) return null;
  const passed = wholeMonths(loan.balanceDate, today());
  if (passed < 1) return null;
  const currentBalance = balanceSince(loan, loan.currentBalance, loan.balanceDate, passed);
  const balanceDate = addMonths(loan.balanceDate, passed);
  const started = graceKnown(loan) && monthsApart(loan.graceEnd!, balanceDate) >= 0;
  // While only the interest is paid, the balance stays as it was and there is nothing to update.
  if (graceKnown(loan) && !started && currentBalance === loan.currentBalance) return null;
  return { ...loan, currentBalance, balanceDate, ...(started ? { status: "active" as const } : {}), ...(currentBalance === 0 ? { status: "paid" as const } : {}) };
}
