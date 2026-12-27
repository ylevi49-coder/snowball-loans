import type { Loan, PayoffPlan, MonthlyAction, ActionItem, SimMonthRow, PayoffStrategy } from "@/types";
import { MAX_MONTHS } from "./loanEngine";
import { dueIn, termsOf, type Terms } from "./schedule";
import { addMonths, today } from "./utils";

const PAID = 0.005;

interface LoanState {
  loan: Loan;
  terms: (month: number) => Terms;
  balance: number;
  paidOffMonth: number; // 0 while open
  totalInterest: number;
  totalPaid: number;
  rows: SimMonthRow[];
}

function sortLoans(loans: Loan[], strategy: PayoffStrategy, manualOrder: string[]): Loan[] {
  const list = [...loans];
  if (strategy === "snowball") return list.sort((a, b) => a.currentBalance - b.currentBalance);
  if (strategy === "avalanche") return list.sort((a, b) => b.annualInterestRate - a.annualInterestRate);
  const pos = (l: Loan) => {
    const i = manualOrder.indexOf(l.id);
    return i === -1 ? Infinity : i;
  };
  return list.sort((a, b) => (pos(a) === pos(b) ? 0 : pos(a) - pos(b)));
}

/** Every loan gets its payment, and all money that is left goes to the first open loan in the order. */
export function runPayoffSimulation(
  loans: Loan[],
  extraMonthly: number,
  strategy: PayoffStrategy,
  manualOrder: string[] = []
): PayoffPlan {
  const active = loans.filter((l) => l.status === "active" && l.currentBalance > 0);
  return simulate(sortLoans(active, strategy, manualOrder), Math.max(0, extraMonthly), strategy);
}

/** Every loan pays only its own payment. Money freed by a finished loan is not used. */
export function runBaselineSimulation(loans: Loan[]): PayoffPlan {
  return simulate(loans.filter((l) => l.status === "active" && l.currentBalance > 0), 0, "baseline");
}

function simulate(sorted: Loan[], extraMonthly: number, strategy: PayoffStrategy | "baseline"): PayoffPlan {
  const pool = strategy !== "baseline";
  const states: LoanState[] = sorted.map((loan) => ({
    loan,
    terms: termsOf(loan),
    balance: loan.currentBalance,
    paidOffMonth: 0,
    totalInterest: 0,
    totalPaid: 0,
    rows: [],
  }));
  const monthlyActions: MonthlyAction[] = [];
  const startDate = today();

  for (let month = 1; month <= MAX_MONTHS; month++) {
    const open = states.filter((s) => s.paidOffMonth === 0);
    if (open.length === 0) break;
    const date = addMonths(startDate, month - 1);

    // With a bank table the rate and the payment can be different every month.
    const own = open.map((s) => dueIn(s.terms(month), s.balance));
    const due = open.map((s, i) => s.balance + own[i].interest);
    const pays = own.map((o) => o.own);
    const freed = states.filter((s) => s.paidOffMonth > 0).reduce((t, s) => t + s.terms(month).payment, 0);
    if (pool) {
      const budget = open.reduce((t, s) => t + s.terms(month).payment, 0) + freed + extraMonthly;
      let left = budget - pays.reduce((a, b) => a + b, 0);
      for (let i = 0; i < open.length && left > PAID; i++) {
        const add = Math.min(left, due[i] - pays[i]);
        pays[i] += add;
        left -= add;
      }
    }

    const openedWith = open.map((s) => s.balance);
    const actions: ActionItem[] = open.map((s, i) => {
      const interest = own[i].interest;
      const payment = pays[i];
      const newBalance = due[i] - payment < PAID ? 0 : due[i] - payment;
      const isExtra = payment - own[i].own > PAID;
      s.balance = newBalance;
      s.totalInterest += interest;
      s.totalPaid += payment;
      if (newBalance === 0) s.paidOffMonth = month;
      const row = { payment, principal: payment - interest, interest, balance: newBalance, isExtra };
      s.rows.push({ month, date, ...row });
      return { loanId: s.loan.id, loanName: s.loan.name, ...row, note: newBalance === 0 ? "שולם במלואו!" : undefined };
    });

    monthlyActions.push({
      month,
      date,
      actions,
      totalPayment: actions.reduce((s, a) => s + a.payment, 0),
      freedAmount: pool ? states.filter((s) => s.paidOffMonth > 0).reduce((t, s) => t + s.terms(month).payment, 0) : 0,
      activeLoans: states.filter((s) => s.paidOffMonth === 0).map((s) => s.loan.id),
    });

    // Nothing went down this month and the terms no longer change, so nothing ever will.
    const steady = open.every((s) => !s.loan.useSchedule || month >= (s.loan.importedSchedule?.length ?? 0));
    if (steady && open.every((s, i) => s.balance >= openedWith[i])) break;
  }

  const unpaid = states.filter((s) => s.paidOffMonth === 0);
  const totalMonths = unpaid.length > 0 ? monthlyActions.length : Math.max(0, ...states.map((s) => s.paidOffMonth));
  const sum = (f: (s: LoanState) => number) => Math.round(states.reduce((t, s) => t + f(s), 0));

  return {
    strategy,
    loanResults: states.map((s) => ({
      loanId: s.loan.id,
      loanName: s.loan.name,
      paidOffMonth: s.paidOffMonth,
      totalInterest: Math.round(s.totalInterest * 100) / 100,
      totalPaid: Math.round(s.totalPaid * 100) / 100,
      monthlyRows: s.rows,
    })),
    monthlyActions,
    unpaidLoans: unpaid.map((s) => s.loan.name),
    totalInterest: sum((s) => s.totalInterest),
    totalMonths,
    totalPaid: sum((s) => s.totalPaid),
    payoffDate: totalMonths > 0 ? addMonths(startDate, totalMonths - 1) : startDate,
  };
}

/** What a plan saves against paying without a strategy. null when one of the two never ends. */
export function savings(plan: PayoffPlan | null, baseline: PayoffPlan | null): { interest: number; months: number } | null {
  if (!plan || !baseline || plan.unpaidLoans.length > 0 || baseline.unpaidLoans.length > 0) return null;
  return {
    interest: baseline.totalInterest - plan.totalInterest,
    months: baseline.totalMonths - plan.totalMonths,
  };
}
