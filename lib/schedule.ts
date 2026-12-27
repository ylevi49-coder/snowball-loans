import type { ImportedPaymentRow, Loan } from "@/types";
import { addMonths, monthsApart, periodsApart, today, wholeMonths } from "./utils";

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

/** The balance before the first row of the table. */
export function openingBalance(rows: ImportedPaymentRow[]): number | undefined {
  const { balance, principal } = rows[0] ?? {};
  return balance === undefined || principal === undefined ? undefined : balance + principal;
}

/* ───────────── What happens to a loan in one month ───────────── */

/** Part of a month: first the balance grows, then a payment comes. Shares are of the balance at that moment. */
interface Step {
  /** Interest and linkage together. */
  growth: number;
  interest: number;
  /** What goes to the loan, without insurance or fees. */
  payment: number;
  fees: number;
  /** The table's last payment also takes the few shekels that rounding left over. */
  last: boolean;
}

export interface Terms {
  steps(month: number): Step[];
  /** What the person sets aside for this loan each month. One big payment at the end is not monthly money. */
  budget(month: number): number;
  /** Yearly cost in percent, on average from one month to another. */
  cost(from: number, to: number): number;
  /** The first month in which the loan exists, so extra money can go to it. */
  opens: number;
  /** The last month in which the terms still change. */
  settled: number;
}

/** Months between the payments of a table: 1, or 3 when the loan is paid every quarter. */
function spacing(rows: ImportedPaymentRow[]): number {
  const seen = new Map<number, number>();
  rows.forEach((r, i) => {
    const before = rows[i - 1]?.date;
    if (!before || !r.date) return;
    const n = Math.max(1, periodsApart(before, r.date));
    seen.set(n, (seen.get(n) ?? 0) + 1);
  });
  return [...seen].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 1;
}

/** The last payment is often a few shekels, or the whole loan at once, so the one before it is the usual one. */
const usualPayment = (rows: ImportedPaymentRow[]) => rows[rows.length - 2]?.payment ?? 0;

/** What a loan takes out of an ordinary month. A payment for a quarter is divided, and one big payment at the end is not monthly. */
export function monthlyShare(loan: Loan): number {
  const rows = scheduleOf(loan);
  if (!rows) return loan.monthlyPayment;
  const usual = usualPayment(rows);
  const isLast = rowOfDay(rows, today()) + 2 >= rows.length;
  return (isLast && loan.monthlyPayment > 2 * usual ? usual : loan.monthlyPayment) / spacing(rows);
}

/** The balance after a number of monthly payments. When the payment doesn't cover the interest, the debt grows. */
export function balanceAfter(balance: number, annualRate: number, payment: number, months: number): number {
  let b = balance;
  for (let i = 0; i < months && b > 0; i++) b = Math.max(0, b * (1 + annualRate / 1200) - payment);
  return Math.round(b * 100) / 100;
}

/** The month of the first payment in a plan: the next date in the banks' tables, and otherwise a month from now. */
export function firstPaymentDate(loans: Loan[], day = today()): string {
  const next = loans.map((l) => {
    const rows = scheduleOf(l);
    return rows?.[rowOfDay(rows, day) + 1]?.date;
  });
  return [addMonths(day, 1), ...next.filter((d): d is string => Boolean(d))].sort()[0];
}

const flatStep = (yearlyRate: number, payment: number): Step => {
  const share = yearlyRate / 1200;
  return { growth: share, interest: share, payment, fees: 0, last: false };
};

/**
 * What each row did to the balance according to the bank's own numbers: interest, linkage to an index, days counted
 * instead of months, insurance inside the payment. The same shares then work on a balance that went down faster.
 */
function rowStep(rows: ImportedPaymentRow[], i: number, yearlyRate: number): Step {
  const r = rows[i];
  const prev = rows[i - 1];
  const months = prev?.date && r.date ? periodsApart(prev.date, r.date) : 1;
  const open = i > 0 ? prev.balance : openingBalance(rows);
  const paid = r.payment ?? 0;
  const parts = r.principal !== undefined && r.interest !== undefined ? r.principal + r.interest : undefined;
  const fees = parts !== undefined && parts >= 0 && paid - parts > 0.5 ? paid - parts : 0;
  const payment = paid - fees;
  const stated = (yearlyRate / 1200) * (months || 0.5);
  let interest = stated;
  let growth = stated;
  if (open !== undefined && open > 1) {
    if (r.interest !== undefined) interest = r.interest / open;
    const seen = r.balance === undefined ? NaN : (r.balance + payment) / open - 1;
    const expected = r.interest !== undefined ? interest : stated;
    // A big difference is not linkage but rows that are missing from the file.
    growth = Math.abs(seen - expected) <= 0.02 * Math.max(1, months) ? seen : expected;
    if (r.interest === undefined) interest = Math.min(growth, Math.max(0, interest));
  }
  return { growth, interest, payment, fees, last: i === rows.length - 1 && (r.balance ?? 0) < 1 };
}

/** Terms of a loan for each month of a plan. Month 1 is the month of the given first payment. */
export function termsOf(loan: Loan, first: string, day = today()): Terms {
  const rows = scheduleOf(loan);
  if (!rows) {
    // A month's interest comes with the first payment, so it is a month from now also when the plan starts earlier.
    const wait = monthsApart(first, addMonths(day, 1));
    const steps = [flatStep(loan.annualInterestRate, loan.monthlyPayment)];
    return { steps: (m) => (m > wait ? steps : []), budget: (m) => (m > wait ? loan.monthlyPayment : 0), cost: () => loan.annualInterestRate, opens: 1, settled: wait };
  }

  const usual = usualPayment(rows);
  const gap = spacing(rows);
  const table: Step[][] = [];
  const budgets: number[] = [];
  const from = rowOfDay(rows, day) + 1;
  let rate = loan.annualInterestRate;
  let opens = 1;
  let filled = 0; // months that already have their steps
  for (let i = 0; i < rows.length; i++) {
    rate = rows[i].annualRate ?? rate;
    if (i < from) continue;
    const step = rowStep(rows, i, rate);
    const at = Math.max(filled, rows[i].date ? monthsApart(first, rows[i].date!) + 1 : filled + 1, 1);
    // A loan that starts later has no interest before that.
    if (i === 0 && at > gap) { opens = at - gap; filled = opens; }
    // Payments every three months: the interest is spread over the months before each one.
    const share = at > filled ? at - filled : 1;
    const growth = (1 + step.growth) ** (1 / share) - 1;
    const part = step.growth === 0 ? step.interest / share : (growth * step.interest) / step.growth;
    for (let k = 1; k < share; k++) table[filled + k - 1] = [{ growth, interest: part, payment: 0, fees: 0, last: false }];
    (table[at - 1] ??= []).push({ ...step, growth, interest: part });
    budgets[at - 1] = (budgets[at - 1] ?? 0) + (i === rows.length - 1 ? usual : rows[i].payment ?? 0);
    filled = at;
  }
  // After the table ends the usual payment goes on.
  const after = [flatStep(rate, usual / gap)];
  const upTo = [0]; // growth of all months so far
  for (let m = 1; m <= filled; m++) upTo[m] = upTo[m - 1] + (table[m - 1] ?? []).reduce((t, s) => t + s.growth, 0);
  const grown = (m: number) => (m <= filled ? upTo[m] : upTo[filled] + ((m - filled) * rate) / 1200);
  return {
    steps: (month) => (month > filled ? after : table[month - 1] ?? []),
    budget: (month) => (month > filled ? usual / gap : budgets[month - 1] ?? 0),
    cost: (a, b) => ((grown(Math.max(a, b)) - grown(a - 1)) / (Math.max(a, b) - a + 1)) * 1200,
    opens,
    settled: filled,
  };
}

export interface MonthOfLoan { balance: number; paid: number; interest: number; other: number }

/** One month of one loan with its own payment only. Other is linkage, insurance and fees. */
export function payOwn(steps: Step[], opened: number): MonthOfLoan {
  let balance = opened;
  let paid = 0;
  let interest = 0;
  let grown = 0;
  let fees = 0;
  for (const s of steps) {
    if (balance <= 0) break;
    interest += balance * s.interest;
    grown += balance * s.growth;
    const due = balance * (1 + s.growth);
    const own = s.last && due - s.payment <= 5 ? due : Math.min(s.payment, due);
    balance = due - own;
    fees += s.fees;
    paid += own + s.fees;
  }
  return { balance, paid, interest, other: grown - interest + fees };
}

/** Moves a loan with a bank table to its state today: balance, rate and next payment. */
export function atToday(loan: Loan, day = today()): Loan {
  const rows = scheduleOf(loan);
  if (!rows || loan.status === "frozen") return loan;
  const at = rowOfDay(rows, day);
  const next = rows[at + 1];
  let balance = at >= 0 ? rows[at].balance : openingBalance(rows) ?? loan.currentBalance;
  if (loan.ownBalance !== undefined && loan.balanceDate) {
    // From the balance the person gave, on with the payments that came after it.
    balance = loan.ownBalance;
    let rate = loan.annualInterestRate;
    rows.forEach((r, i) => {
      rate = r.annualRate ?? rate;
      if (r.date && r.date > loan.balanceDate! && r.date <= day) balance = payOwn([rowStep(rows, i, rate)], balance!).balance;
    });
  }
  if (balance === undefined) return loan;
  const last = rows[rows.length - 1];
  const usual = usualPayment(rows);
  if (!next && balance >= 1 && last.date) {
    // The table ended and the loan didn't: the usual payment goes on.
    const since = loan.ownBalance !== undefined && loan.balanceDate! > last.date ? loan.balanceDate! : last.date;
    balance = balanceAfter(balance, last.annualRate ?? loan.annualInterestRate, usual / spacing(rows), wholeMonths(since, day));
  }
  if (balance < 1 && (!next || loan.ownBalance !== undefined)) return { ...loan, currentBalance: 0, status: "paid" };
  const known = rows.slice(0, at + 2).filter((r) => r.annualRate !== undefined);
  return {
    ...loan,
    currentBalance: Math.max(0, Math.round(balance * 100) / 100),
    monthlyPayment: next?.payment ?? usual,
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
