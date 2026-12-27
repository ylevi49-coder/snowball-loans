import type { Loan, PayoffPlan, MonthlyAction, ActionItem, SimMonthRow, PayoffStrategy } from "@/types";
import { firstPaymentDate, payOwn, termsOf, type Terms } from "./schedule";
import { addMonths } from "./utils";

/** A plan longer than this is shown as one that doesn't end. */
export const MAX_MONTHS = 1200;
const PAID = 0.005;

interface LoanState {
  loan: Loan;
  terms: Terms;
  balance: number;
  paidOffMonth: number; // 0 while open
  totalInterest: number;
  totalOther: number;
  totalPaid: number;
  rows: SimMonthRow[];
}

/** The month of the first payment of a plan. A single loan shown beside the plan counts its months from it too. */
export const planStart = (loans: Loan[]) => firstPaymentDate(loans.filter(inPlan));

const inPlan = (l: Loan) => l.status === "active" && l.currentBalance > 0;

/** Every loan gets its payment, and all money that is left goes to the first open loan in the order. */
export function runPayoffSimulation(
  loans: Loan[],
  extraMonthly: number,
  strategy: PayoffStrategy,
  manualOrder: string[] = []
): PayoffPlan {
  const active = loans.filter(inPlan);
  const extra = Math.max(0, extraMonthly);
  if (strategy === "snowball") return simulate(active, extra, strategy, smallestFirst);
  if (strategy === "manual") {
    const place = (s: LoanState) => { const i = manualOrder.indexOf(s.loan.id); return i === -1 ? manualOrder.length : i; };
    return simulate(active, extra, strategy, () => (a, b) => place(a) - place(b));
  }
  // Fixed rates have one right order. When rates change by a table, the dearest loan depends on how far ahead one
  // looks, so a few ways are calculated and the cheapest is taken.
  if (!active.some((l) => l.useSchedule)) return simulate(active, extra, strategy, dearestFirst("now"));
  const plans = (["table", "now"] as const).map((ahead) => simulate(active, extra, strategy, dearestFirst(ahead)));
  plans.push(simulate(active, extra, strategy, dearestFirst(plans[0].totalMonths)), simulate(active, extra, strategy, smallestFirst));
  return plans.reduce((best, p) => (p.unpaidLoans.length - best.unpaidLoans.length || p.totalPaid - best.totalPaid) < 0 ? p : best);
}

/** Every loan pays only its own payment. Money freed by a finished loan is not used. */
export function runBaselineSimulation(loans: Loan[], start?: string): PayoffPlan {
  return simulate(loans.filter(inPlan), 0, "baseline", () => () => 0, start);
}

/** Who gets the extra money first. Asked again every month, because rates in a table change. */
type Order = (month: number) => (a: LoanState, b: LoanState) => number;
const smallestFirst: Order = () => (a, b) => a.loan.currentBalance - b.loan.currentBalance;
/** By the cost of this month, or by the average up to the end of each table or up to a given month. */
const dearestFirst = (ahead: "now" | "table" | number): Order => (month) => {
  const cost = (s: LoanState) => Math.round(s.terms.cost(month, ahead === "now" ? month : ahead === "table" ? s.terms.settled : ahead) * 1e6);
  return (a, b) => cost(b) - cost(a) || smallestFirst(month)(a, b);
};

function simulate(loans: Loan[], extraMonthly: number, strategy: PayoffStrategy | "baseline", byOrder: Order, startDate = planStart(loans)): PayoffPlan {
  const pool = strategy !== "baseline";
  const states: LoanState[] = loans
    .map((loan) => ({ loan, terms: termsOf(loan, startDate), balance: loan.currentBalance, paidOffMonth: 0, totalInterest: 0, totalOther: 0, totalPaid: 0, rows: [] }))
    .sort(byOrder(1));
  const monthlyActions: MonthlyAction[] = [];
  const settled = Math.max(0, ...states.map((s) => s.terms.settled));

  for (let month = 1; month <= MAX_MONTHS; month++) {
    const open = states.filter((s) => s.paidOffMonth === 0);
    if (open.length === 0) break;
    const date = addMonths(startDate, month - 1);
    const freed = states.filter((s) => s.paidOffMonth > 0).reduce((t, s) => t + s.terms.budget(month), 0);

    const own = new Map(open.map((s) => [s, payOwn(s.terms.steps(month), s.balance)]));
    const added = new Map<LoanState, number>();
    if (pool) {
      let left = freed + extraMonthly + open.reduce((t, s) => t + Math.max(0, s.terms.budget(month) - own.get(s)!.paid), 0);
      for (const s of [...open].sort(byOrder(month))) {
        if (left <= PAID) break;
        if (month < s.terms.opens) continue;
        const add = Math.min(left, own.get(s)!.balance);
        added.set(s, add);
        left -= add;
      }
    }

    let moved = false;
    const actions: ActionItem[] = open.map((s) => {
      const { paid, interest, other, balance: rest } = own.get(s)!;
      const extra = added.get(s) ?? 0;
      const payment = paid + extra;
      const balance = rest - extra < PAID ? 0 : rest - extra;
      const principal = s.balance - balance;
      if (principal > 0) moved = true;
      s.balance = balance;
      s.totalInterest += interest;
      s.totalOther += other;
      s.totalPaid += payment;
      if (balance === 0) s.paidOffMonth = month;
      const row = { payment, principal, interest, other, balance, isExtra: extra > PAID };
      s.rows.push({ month, date, ...row });
      return { loanId: s.loan.id, loanName: s.loan.name, ...row, note: balance === 0 ? "שולם במלואו!" : undefined };
    });

    const activeLoans = states.filter((s) => s.paidOffMonth === 0).map((s) => s.loan.id);
    monthlyActions.push({
      month,
      date,
      actions,
      totalPayment: actions.reduce((s, a) => s + a.payment, 0),
      freedAmount: pool ? states.filter((s) => s.paidOffMonth > 0).reduce((t, s) => t + s.terms.budget(month), 0) : 0,
      activeLoans,
    });

    // Nothing went down this month and the terms no longer change, so nothing ever will.
    if (!moved && month >= settled) break;
  }

  const unpaid = states.filter((s) => s.paidOffMonth === 0);
  const totalMonths = unpaid.length > 0 ? monthlyActions.length : Math.max(0, ...states.map((s) => s.paidOffMonth));
  const sum = (f: (s: LoanState) => number) => Math.round(states.reduce((t, s) => t + f(s), 0));
  const cents = (n: number) => Math.round(n * 100) / 100;

  return {
    strategy,
    loanResults: states.map((s) => ({
      loanId: s.loan.id,
      loanName: s.loan.name,
      paidOffMonth: s.paidOffMonth,
      totalInterest: cents(s.totalInterest),
      totalOther: cents(s.totalOther),
      totalPaid: cents(s.totalPaid),
      monthlyRows: s.rows,
    })),
    monthlyActions,
    unpaidLoans: unpaid.map((s) => s.loan.name),
    totalInterest: sum((s) => s.totalInterest),
    totalOther: sum((s) => s.totalOther),
    totalMonths,
    totalPaid: sum((s) => s.totalPaid),
    payoffDate: addMonths(startDate, Math.max(0, totalMonths - 1)),
  };
}

/**
 * What a plan saves against paying without a strategy. null when one of the two never ends.
 * The debt is the same in both, so the difference in all payments is the interest, linkage and insurance that are saved.
 */
export function savings(plan: PayoffPlan | null, baseline: PayoffPlan | null): { interest: number; months: number } | null {
  if (!plan || !baseline || plan.unpaidLoans.length > 0 || baseline.unpaidLoans.length > 0) return null;
  return {
    interest: baseline.totalPaid - plan.totalPaid,
    months: baseline.totalMonths - plan.totalMonths,
  };
}
