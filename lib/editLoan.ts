import type { Loan } from "@/types";
import { atToday, balanceAfter, monthlyShare, scheduleOf } from "./schedule";
import { addMonths, today, wholeMonths } from "./utils";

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
  return {
    ...loan,
    ...(loan.importedSchedule ? { useSchedule: false, ownBalance: undefined } : {}),
    annualInterestRate,
    monthlyPayment: payment,
    currentBalance: balanceAfter(currentBalance, annualInterestRate, payment, passed),
    balanceDate: sameBalance && loan.balanceDate ? loan.balanceDate : addMonths(day, passed),
  };
}

/** A typed balance stays as it was while the payments go on. Returns the loan as it should be by now, or null when it is up to date. */
export function movedOn(loan: Loan): Loan | null {
  if (scheduleOf(loan) || loan.status !== "active" || !loan.balanceDate || loan.currentBalance <= 0) return null;
  const passed = wholeMonths(loan.balanceDate, today());
  if (passed < 1) return null;
  const currentBalance = balanceAfter(loan.currentBalance, loan.annualInterestRate, loan.monthlyPayment, passed);
  return { ...loan, currentBalance, balanceDate: addMonths(loan.balanceDate, passed), ...(currentBalance === 0 ? { status: "paid" as const } : {}) };
}
