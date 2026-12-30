import type { ActionItem, Assumptions, Loan, MonthlyAction, OneTime, PayoffPlan, PayoffStrategy, SimMonthRow } from "@/types";
import { firstPaymentDate, graceKnown, payOwn, termsOf, type Terms } from "./schedule";
import { MAX_MONTHS, addMonths, monthsApart, today } from "./utils";

/** A plan longer than this is shown as one that doesn't end. */
export { MAX_MONTHS };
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

/** Loans that are paid now, and loans in grace whose end is known. */
export const inPlan = (l: Loan) => (l.status === "active" || graceKnown(l)) && l.currentBalance > 0;
/** A loan looked at alone counts as paid by its payment, also when it is frozen now. */
export const asOpen = (l: Loan): Loan => (graceKnown(l) ? l : { ...l, status: "active" });

export interface PlanOptions extends Assumptions { oneTime?: OneTime }
const hasFee = (l: Loan) => (l.prepayFee ?? 0) > 0 || (l.prepayPercent ?? 0) > 0;
const hasLimits = (l: Loan) => hasFee(l) || (l.prepayMinPercent ?? 0) > 0;

/** Every loan gets its payment, and all money that is left goes to the first open loan in the order. */
export function runPayoffSimulation(
  loans: Loan[],
  extraMonthly: number,
  strategy: PayoffStrategy,
  manualOrder: string[] = [],
  options: PlanOptions = {}
): PayoffPlan {
  const active = loans.filter(inPlan);
  const extra = Math.max(0, extraMonthly);
  const run = (order: Order, how?: Early) => simulate(active, extra, strategy, order, options, how);
  const cheapest = (plans: PayoffPlan[]) => plans.reduce((best, p) => ((p.unpaidLoans.length - best.unpaidLoans.length || p.totalPaid - best.totalPaid) < 0 ? p : best));
  // With a fee or a minimum it matters how often money is moved, and whether it waits for the first loan or goes on
  // to the next one that can take it. A few ways are calculated and the cheapest is taken.
  // Leaving loans with a fee alone is one of them.
  const limited = active.some(hasLimits);
  const everyFew = !active.some((l) => (l.prepayFee ?? 0) > 0) ? [] : active.length > 8 ? [12] : [3, 6, 12];
  const best = (order: Order) => {
    if (!limited) return run(order);
    const [goesOn, waits] = [false, true].map((w) => run(order, { every: 1, waits: w, spares: false }));
    const first = cheapest([goesOn, waits]);
    const plans = [first, ...everyFew.map((every) => run(order, { every, waits: first === waits, spares: false }))];
    if (active.some(hasFee)) plans.push(run(order, { every: 1, waits: false, spares: true }));
    return cheapest(plans);
  };
  if (strategy === "snowball") return best(smallestFirst);
  if (strategy === "manual") {
    const place = (s: LoanState) => { const i = manualOrder.indexOf(s.loan.id); return i === -1 ? manualOrder.length : i; };
    return best(() => (a, b) => place(a) - place(b));
  }
  // Fixed rates have one right order. When rates change by a table, the dearest loan depends on how far ahead one
  // looks, so a few ways are calculated and the cheapest is taken.
  if (!active.some((l) => l.useSchedule)) return limited ? cheapest([best(dearestFirst("now")), best(noFeeFirst(dearestFirst("now"))), best(smallestFirst)]) : run(dearestFirst("now"));
  const orders: Order[] = [dearestFirst("table"), dearestFirst("now")];
  const plans = orders.map((o) => run(o));
  orders.push(dearestFirst(plans[0].totalMonths));
  plans.push(run(orders[2]));
  if (!limited) return cheapest([...plans, run(smallestFirst)]);
  const dearest = orders[plans.indexOf(cheapest(plans))];
  return cheapest([best(dearest), best(noFeeFirst(dearest)), best(smallestFirst)]);
}

/** Every loan pays only its own payment. Money freed by a finished loan is not used. */
export function runBaselineSimulation(loans: Loan[], start?: string, assume: Assumptions = {}): PayoffPlan {
  return simulate(loans.filter(inPlan), 0, "baseline", () => () => 0, { primeChange: assume.primeChange, indexYearly: assume.indexYearly }, undefined, start);
}

/** Who gets the extra money first. Asked again every month, because rates in a table change. */
type Order = (month: number) => (a: LoanState, b: LoanState) => number;
const smallestFirst: Order = () => (a, b) => a.loan.currentBalance - b.loan.currentBalance;
/** Loans that take early payments without a fee come first. */
const noFeeFirst = (order: Order): Order => (month) => (a, b) => Number(hasFee(a.loan)) - Number(hasFee(b.loan)) || order(month)(a, b);
/** By the cost of this month, or by the average up to the end of each table or up to a given month. */
const dearestFirst = (ahead: "now" | "table" | number): Order => (month) => {
  const cost = (s: LoanState) => Math.round(s.terms.cost(month, ahead === "now" ? month : ahead === "table" ? Math.min(s.terms.settled, MAX_MONTHS) : ahead) * 1e6);
  return (a, b) => cost(b) - cost(a) || smallestFirst(month)(a, b);
};

/** How early payments are made: once in so many months, and whether the money waits for the first loan in the order. */
interface Early { every: number; waits: boolean; /** No early payments to loans that ask a fee. */ spares: boolean }

/** What one loan takes of the free money, and the fee for it. null when nothing can be paid early now. */
function takeEarly(loan: Loan, terms: Terms, month: number, due: number, free: number, now: boolean): { add: number; fee: number } | null {
  const fixed = loan.prepayFee ?? 0;
  const part = (loan.prepayPercent ?? 0) / 100;
  if (free >= due * (1 + part) + fixed) {
    const fee = due * part + fixed;
    // When the next regular payment ends the loan anyway, only a month of interest can be saved.
    const growth = terms.cost(month + 1, month + 1) / 1200;
    if (fee > 0 && due * (1 + growth) <= terms.budget(month + 1) && fee >= due * growth) return null;
    return { add: due, fee };
  }
  const add = (free - fixed) / (1 + part);
  if (!now || add <= PAID || add < ((loan.prepayMinPercent ?? 0) / 100) * due) return null;
  return { add, fee: add * part + fixed };
}

function simulate(loans: Loan[], extraMonthly: number, strategy: PayoffStrategy | "baseline", byOrder: Order, options: PlanOptions = {}, how: Early = { every: 1, waits: false, spares: false }, startDate = planStart(loans)): PayoffPlan {
  const pool = strategy !== "baseline";
  const states: LoanState[] = loans
    .map((loan) => ({ loan, terms: termsOf(loan, startDate, options), balance: loan.currentBalance, paidOffMonth: 0, totalInterest: 0, totalOther: 0, totalPaid: 0, rows: [] }))
    .sort(byOrder(1));
  const monthlyActions: MonthlyAction[] = [];
  const limited = loans.some(hasLimits);
  /** Can money for an early payment of this loan be worth waiting for? */
  const takes = (l: Loan) => !(how.spares && hasFee(l));
  const oneTime = pool && options.oneTime && options.oneTime.amount > 0 ? options.oneTime : null;
  // Money that comes later this month joins the first payment, also when that is in the next month.
  const oneTimeAt = !oneTime ? 0 : oneTime.month >= today().slice(0, 7) ? Math.max(1, monthsApart(startDate, oneTime.month) + 1) : 0;
  let kept = 0; // money that waits for a later month
  let oneTimeLeft = oneTime?.amount ?? 0;
  let totalFees = 0;
  const settled = Math.max(0, ...states.map((s) => s.terms.settled));

  for (let month = 1; month <= MAX_MONTHS; month++) {
    const open = states.filter((s) => s.paidOffMonth === 0);
    if (open.length === 0) break;
    const date = addMonths(startDate, month - 1);
    const freed = states.filter((s) => s.paidOffMonth > 0).reduce((t, s) => t + s.terms.budget(month), 0);

    const own = new Map(open.map((s) => [s, payOwn(s.terms.steps(month), s.balance)]));
    const added = new Map<LoanState, { add: number; fee: number }>();
    if (pool) {
      const once = oneTime && month === oneTimeAt ? oneTime.amount : 0;
      let left = kept + once + freed + extraMonthly + open.reduce((t, s) => t + Math.max(0, s.terms.budget(month) - own.get(s)!.paid), 0);
      for (const s of [...open].sort(byOrder(month))) {
        if (left <= PAID) break;
        const due = own.get(s)!.balance;
        if (month < s.terms.opens || due <= 0 || !takes(s.loan)) continue;
        // Without interest an early payment saves nothing, so a fee for it is lost.
        if (hasFee(s.loan) && s.terms.cost(month, Math.max(month, Math.min(s.terms.settled, MAX_MONTHS))) <= 0) continue;
        const early = hasLimits(s.loan) ? takeEarly(s.loan, s.terms, month, due, left, month % how.every === 0 || once > 0) : { add: Math.min(left, due), fee: 0 };
        if (early) {
          added.set(s, early);
          left -= early.add + early.fee;
        } else if (how.waits) break;
      }
      // Monthly money that no loan can take stays with the person. Money for an early payment is kept for it.
      left = Math.max(0, left);
      kept = open.some((s) => hasLimits(s.loan) && takes(s.loan)) ? left : Math.min(left, kept + once);
      if (oneTimeAt > 0 && month >= oneTimeAt) oneTimeLeft = Math.min(oneTimeLeft, left);
    }

    let moved = false;
    const actions: ActionItem[] = open.map((s) => {
      const { paid, interest, other, balance: rest } = own.get(s)!;
      const { add: extra, fee } = added.get(s) ?? { add: 0, fee: 0 };
      const payment = paid + extra + fee;
      const balance = rest - extra < PAID ? 0 : rest - extra;
      const principal = s.balance - balance;
      if (principal > 0) moved = true;
      s.balance = balance;
      s.totalInterest += interest;
      s.totalOther += other + fee;
      totalFees += fee;
      s.totalPaid += payment;
      if (balance === 0) s.paidOffMonth = month;
      const row = { payment, principal, interest, other: other + fee, balance, isExtra: extra > PAID, ...(fee > 0 ? { fee } : {}) };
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
      kept: activeLoans.length > 0 ? kept : 0,
      activeLoans,
    });

    // Nothing went down this month and the terms no longer change, so nothing ever will.
    if (!moved && month > settled && month >= oneTimeAt && (kept <= PAID || !limited)) break;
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
    totalFees: Math.round(totalFees),
    oneTimeLeft: cents(oneTimeLeft),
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
