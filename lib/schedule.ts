import type { Assumptions, ImportedPaymentRow, Loan } from "@/types";
import { MAX_MONTHS, addMonths, monthsApart, periodsApart, today, wholeMonths } from "./utils";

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
  /** A grace period in which only the interest is paid, whatever the balance is. */
  onlyInterest?: boolean;
}

export interface Terms {
  steps(month: number): Step[];
  /** What the person sets aside for this loan each month. One big payment at the end is not monthly money. */
  budget(month: number): number;
  /** Yearly cost in percent, on average from one month to another. */
  cost(from: number, to: number): number;
  /** The first month in which the loan exists, so extra money can go to it. */
  opens: number;
  /** The last month in which the terms still change. With a rising index there is none. */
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
  if (!rows) return inGrace(loan, addMonths(today(), 1)) ? graceShare(loan) : loan.monthlyPayment;
  const usual = usualPayment(rows);
  const isLast = rowOfDay(rows, today()) + 2 >= rows.length;
  return (isLast && loan.monthlyPayment > 2 * usual ? usual : loan.monthlyPayment) / spacing(rows);
}

/** A loan in grace is part of the plan once it is known when the full payments start. */
export const graceKnown = (loan: Loan) => loan.status === "grace" && Boolean(loan.graceEnd);
/** Is a payment in the month of this day still a grace payment? */
const inGrace = (loan: Loan, day: string) => graceKnown(loan) && monthsApart(day, loan.graceEnd!) > 0;
const graceShare = (loan: Loan) => (loan.gracePays === "nothing" ? 0 : (loan.currentBalance * loan.annualInterestRate) / 1200);

/** The balance after some monthly payments since a day, with the grace period when there is one. */
export function balanceSince(loan: Loan, balance: number, from: string, months: number): number {
  const waits = Math.min(months, graceKnown(loan) ? Math.max(0, monthsApart(from, loan.graceEnd!) - 1) : loan.status === "grace" || loan.status === "frozen" ? months : 0);
  const grown = graceKnown(loan) && loan.gracePays === "nothing" ? balance * (1 + loan.annualInterestRate / 1200) ** waits : balance;
  return balanceAfter(grown, loan.annualInterestRate, loan.monthlyPayment, months - waits);
}

/** The balance after a number of monthly payments. When the payment doesn't cover the interest, the debt grows. */
export function balanceAfter(balance: number, annualRate: number, payment: number, months: number): number {
  let b = balance;
  const n = Math.min(months, MAX_MONTHS);
  for (let i = 0; i < n && b > 0; i++) b = Math.max(0, b * (1 + annualRate / 1200) - payment);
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

/** Months that one row of a table covers. */
const periodOf = (rows: ImportedPaymentRow[], i: number) => (i > 0 && rows[i].date && rows[i - 1].date ? Math.max(1, periodsApart(rows[i - 1].date!, rows[i].date!)) : i > 0 ? 1 : spacing(rows));

/** The payment that ends a loan in this many months. */
const paymentFor = (balance: number, growth: number, months: number) => (Math.abs(growth) < 1e-12 ? balance / months : (balance * growth) / (1 - (1 + growth) ** -months));

/**
 * A change in the prime rate moves the payment and not the end of the loan, so the payments are calculated again.
 * Equal payments stay equal, and otherwise the same share of the balance is paid off as in the table.
 */
function withPrime(rows: ImportedPaymentRow[], from: number, steps: Step[], opened: number, delta: number): Step[] {
  let was = opened;
  let now = opened;
  return steps.map((s, k) => {
    const months = periodOf(rows, from + k);
    const by = Math.max(-s.interest, (delta / 1200) * months);
    const growth = s.growth + by;
    const left = steps.length - k;
    const paidOff = was > 0 ? (s.payment - was * s.growth) / was : 0;
    const equal = Math.abs(s.payment - paymentFor(was, s.growth, left)) <= 1 + 0.005 * s.payment;
    const payment = s.payment === 0 ? 0 : s.last ? now * (1 + growth) : equal ? paymentFor(now, growth, left) : Math.max(0, now * (growth + paidOff));
    was = was * (1 + s.growth) - s.payment;
    now = now * (1 + growth) - payment;
    return { ...s, growth, interest: s.interest + by, payment };
  });
}

/** Does the table already count on a rising index? Then the assumption is not added to it again. */
export function countsIndex(rows: ImportedPaymentRow[]): boolean {
  const known = rows.flatMap((r, i) => {
    const open = i > 0 ? rows[i - 1].balance : undefined;
    return open !== undefined && open > 100 && r.balance !== undefined && r.principal !== undefined ? [(r.balance + r.principal) / open - 1] : [];
  });
  return known.length > 0 && known.filter((x) => x > 1e-4).length > known.length * 0.6;
}

const monthOfIndex = (yearly: number) => (1 + yearly / 100) ** (1 / 12);

/** Terms of a loan for each month of a plan. Month 1 is the month of the given first payment. */
export function termsOf(loan: Loan, first: string, assume: Assumptions = {}, day = today()): Terms {
  const rows = scheduleOf(loan);
  const delta = loan.rateType === "prime" ? assume.primeChange ?? 0 : 0;
  const index = loan.rateType === "cpi" && !(rows && countsIndex(rows)) ? monthOfIndex(assume.indexYearly ?? 0) : 1;
  if (!rows) {
    // A month's interest comes with the first payment, so it is a month from now also when the plan starts earlier.
    const wait = monthsApart(first, addMonths(day, 1));
    const full = Math.max(wait, graceKnown(loan) ? monthsApart(first, loan.graceEnd!) : 0); // full payments come after this month
    const grace = full - wait;
    const pays = loan.gracePays !== "nothing";
    const yearly = Math.max(0, loan.annualInterestRate + delta);
    let payment = loan.monthlyPayment;
    if (yearly !== loan.annualInterestRate) {
      const [was, now] = [loan.annualInterestRate / 1200, yearly / 1200];
      const atEnd = (g: number) => loan.currentBalance * (pays ? 1 : (1 + g) ** grace);
      const covered = (atEnd(was) * was) / payment;
      // How many payments it takes today. A loan that never ends keeps its payment.
      if (covered < 1) payment = paymentFor(atEnd(now), now, was === 0 ? atEnd(was) / payment : -Math.log(1 - covered) / Math.log(1 + was));
    }
    const plain = flatStep(yearly, payment);
    const linked = (m: number): Step => (index === 1 ? plain : { ...plain, growth: (1 + plain.growth) * index - 1, interest: plain.interest * index, payment: payment * index ** (m - wait) });
    const fullSteps = [plain];
    return {
      steps: (m) => (m <= wait ? [] : m <= full ? [{ ...linked(m), payment: 0, onlyInterest: pays }] : index === 1 ? fullSteps : [linked(m)]),
      budget: (m) => (m <= wait ? 0 : m <= full ? (pays ? (loan.currentBalance * index ** (m - wait) * yearly) / 1200 : 0) : linked(m).payment),
      cost: () => ((1 + plain.growth) * index - 1) * 1200,
      opens: 1,
      settled: index === 1 ? full : Infinity,
    };
  }

  const usual = usualPayment(rows);
  const gap = spacing(rows);
  // The usual payment when it has to be calculated again: the one before the last.
  let lastUsual = usual;
  const table: Step[][] = [];
  const budgets: number[] = [];
  const from = rowOfDay(rows, day) + 1;
  let ownSteps: Step[] = [];
  let turned = loan.annualInterestRate;
  rows.forEach((r, i) => { turned = r.annualRate ?? turned; if (i >= from) ownSteps.push(rowStep(rows, i, turned)); });
  if (delta !== 0) ownSteps = withPrime(rows, from, ownSteps, (from > 0 ? rows[from - 1].balance : openingBalance(rows)) ?? loan.currentBalance, delta);
  if (delta !== 0 && ownSteps.length > 1) lastUsual = ownSteps[ownSteps.length - 2].payment + ownSteps[ownSteps.length - 2].fees;
  let rate = loan.annualInterestRate;
  let opens = 1;
  let indexed = 0; // months of the index so far, the same for the debt and for the payments
  let filled = 0; // months that already have their steps
  for (let i = 0; i < rows.length; i++) {
    rate = rows[i].annualRate ?? rate;
    if (i < from) continue;
    let step = ownSteps[i - from];
    // Rows after the longest plan all wait in the month after it, so a far date can't make the table endless.
    const at = Math.min(MAX_MONTHS + 1, Math.max(filled, rows[i].date ? monthsApart(first, rows[i].date!) + 1 : filled + 1, 1));
    // A loan that starts later has no interest before that.
    if (i === 0 && at > gap) { opens = at - gap; filled = opens; }
    if (index !== 1) {
      const period = periodOf(rows, i);
      const since = index ** period;
      indexed += period;
      step = { ...step, growth: (1 + step.growth) * since - 1, interest: step.interest * since, payment: step.payment * index ** indexed };
    }
    // Payments every three months: the interest is spread over the months before each one.
    const share = at > filled ? at - filled : 1;
    const growth = (1 + step.growth) ** (1 / share) - 1;
    const part = step.growth === 0 ? step.interest / share : (growth * step.interest) / step.growth;
    for (let k = 1; k < share; k++) table[filled + k - 1] = [{ growth, interest: part, payment: 0, fees: 0, last: false }];
    (table[at - 1] ??= []).push({ ...step, growth, interest: part });
    budgets[at - 1] = (budgets[at - 1] ?? 0) + (i === rows.length - 1 ? lastUsual * index ** indexed : step.payment + step.fees);
    filled = at;
  }
  // After the table ends the usual payment goes on.
  const later = flatStep(Math.max(0, rate + delta), lastUsual / gap);
  const after = (m: number): Step[] => [index === 1 ? later : { ...later, growth: (1 + later.growth) * index - 1, interest: later.interest * index, payment: later.payment * index ** (m - filled + indexed) }];
  const afterSteps = after(0);
  const upTo = [0]; // growth of all months so far
  for (let m = 1; m <= filled; m++) upTo[m] = upTo[m - 1] + (table[m - 1] ?? []).reduce((t, s) => t + s.growth, 0);
  const grown = (m: number) => (m <= filled ? upTo[m] : upTo[filled] + (m - filled) * afterSteps[0].growth);
  return {
    steps: (month) => (month > filled ? (index === 1 ? afterSteps : after(month)) : table[month - 1] ?? []),
    budget: (month) => (month > filled ? (lastUsual / gap) * index ** (month - filled + indexed) : budgets[month - 1] ?? 0),
    cost: (a, b) => ((grown(Math.max(a, b)) - grown(a - 1)) / (Math.max(a, b) - a + 1)) * 1200,
    opens,
    settled: index === 1 ? filled : Infinity,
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
    const own = s.onlyInterest ? balance * s.interest : s.last && due - s.payment <= 5 ? due : Math.min(s.payment, due);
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
