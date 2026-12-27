import type { ImportedPaymentRow, Loan } from "@/types";
import { today } from "./utils";

/** The bank's own payment table drives the calculation until the person changes the loan by hand. */
export function scheduleOf(loan: Loan): ImportedPaymentRow[] | null {
  const rows = loan.importedSchedule;
  if (!rows || rows.length === 0 || loan.useSchedule !== true) return null;
  return rows;
}

/** Index of the last payment up to the given day, -1 when all payments are still ahead. */
export function rowOfDay(rows: ImportedPaymentRow[], day: string): number {
  let at = -1;
  rows.forEach((r, i) => { if (r.date && r.date <= day) at = i; });
  return at;
}

export interface Terms { rate: number; payment: number; last: boolean }

/** Rate and payment for each month from now on: the first item is the next payment. */
export function termsOf(loan: Loan, day = today()): (month: number) => Terms {
  const flat: Terms = { rate: loan.annualInterestRate, payment: loan.monthlyPayment, last: false };
  const rows = scheduleOf(loan);
  if (!rows) return () => flat;
  const ahead = rows.slice(rowOfDay(rows, day) + 1);
  const terms: Terms[] = [];
  let rate = loan.annualInterestRate;
  let payment = loan.monthlyPayment;
  ahead.forEach((r, i) => {
    rate = r.annualRate ?? rate;
    payment = r.payment ?? payment;
    terms.push({ rate, payment, last: i === ahead.length - 1 && (r.balance ?? 0) < 1 });
  });
  // After the table ends the last full payment goes on.
  const after = { rate, payment: terms.length > 1 ? Math.max(payment, terms[terms.length - 2].payment) : payment, last: false };
  return (month) => terms[month - 1] ?? after;
}

/** What one loan has to pay in a month. The table's last payment also takes the small rounding left over. */
export function dueIn(terms: Terms, balance: number): { interest: number; own: number } {
  const interest = (balance * terms.rate) / 100 / 12;
  const all = balance + interest;
  const own = terms.last && all <= terms.payment * 1.05 + 5 ? all : Math.min(terms.payment, all);
  return { interest, own };
}

/** Moves a loan with a bank table to its state today: balance, rate and next payment. */
export function atToday(loan: Loan, day = today()): Loan {
  const rows = scheduleOf(loan);
  if (!rows) return loan;
  const at = rowOfDay(rows, day);
  const next = rows[at + 1];
  const balance = at >= 0 ? rows[at].balance : loan.originalAmount;
  if (balance === undefined) return loan;
  const known = rows.slice(0, at + 2).filter((r) => r.annualRate !== undefined);
  return {
    ...loan,
    currentBalance: balance,
    monthlyPayment: next?.payment ?? loan.monthlyPayment,
    annualInterestRate: known[known.length - 1]?.annualRate ?? loan.annualInterestRate,
  };
}

/** Months in which the rate moved, for showing to the person. */
export function rateChanges(rows: ImportedPaymentRow[]): { date?: string; from: number; to: number }[] {
  const out: { date?: string; from: number; to: number }[] = [];
  let prev: number | undefined;
  for (const r of rows) {
    if (r.annualRate === undefined) continue;
    if (prev !== undefined && Math.abs(r.annualRate - prev) >= 0.05) out.push({ date: r.date, from: prev, to: r.annualRate });
    if (prev === undefined || Math.abs(r.annualRate - prev) >= 0.05) prev = r.annualRate;
  }
  return out;
}
