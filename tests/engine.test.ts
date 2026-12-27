import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { planStart, runBaselineSimulation, runPayoffSimulation, savings } from "@/lib/snowballEngine";
import { calcRemainingMonths, calcTotalInterest, NEVER } from "@/lib/loanEngine";
import { addMonths, csvCell, escapeHtml, formatDate, today, wholeMonths } from "@/lib/utils";
import { totalDebt, totalMonthlyPayment } from "@/lib/loanEngine";
import { movedOn, withNumbers } from "@/lib/editLoan";
import { atToday, balanceAfter } from "@/lib/schedule";
import type { ImportedPaymentRow, Loan } from "@/types";

const loan = (id: string, currentBalance: number, annualInterestRate: number, monthlyPayment: number, extra: Partial<Loan> = {}): Loan => ({
  id, name: id, originalAmount: currentBalance, currentBalance, annualInterestRate, monthlyPayment,
  status: "active", priority: 0, startDate: "2024-01-01", ...extra,
});

beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-01-31T10:00:00+02:00") }); });
afterEach(() => { vi.useRealTimers(); });

test("no interest: months, totals and end date are exact", () => {
  const p = runBaselineSimulation([loan("a", 1000, 0, 300)]);
  expect(p.totalMonths).toBe(4);
  expect(p.totalPaid).toBe(1000);
  expect(p.totalInterest).toBe(0);
  // The first payment carries a full month of interest, so it is a month from now.
  expect(p.payoffDate.slice(0, 7)).toBe("2026-05");
  expect(p.monthlyActions.map((a) => a.date.slice(0, 7))).toEqual(["2026-02", "2026-03", "2026-04", "2026-05"]);
});

test("matches the standard loan formula", () => {
  // 100,000 at 6% over 120 months is 1,110.205 a month.
  const l = loan("a", 100000, 6, 1110.21);
  expect(calcRemainingMonths(l)).toBe(120);
  expect(calcTotalInterest(l)!).toBeGreaterThan(33220);
  expect(calcTotalInterest(l)!).toBeLessThan(33230);
  expect(runBaselineSimulation([l]).totalInterest).toBe(Math.round(calcTotalInterest(l)!));
});

test("money left from a finished loan moves on in the same month", () => {
  const p = runPayoffSimulation([loan("big", 5000, 0, 100), loan("small", 150, 0, 100)], 0, "snowball");
  expect(p.monthlyActions[1].actions.map((a) => [a.loanName, a.payment])).toEqual([["small", 50], ["big", 150]]);
  // Every month but the last pays the whole budget.
  expect(p.monthlyActions.slice(0, -1).every((a) => Math.abs(a.totalPayment - 200) < 1e-6)).toBe(true);
  expect(p.totalMonths).toBe(26);
});

test("avalanche never costs more interest than snowball, and both beat the baseline", () => {
  const ls = [loan("a", 650000, 3.5, 4200), loan("b", 68000, 6.2, 2100), loan("c", 22000, 9.8, 900)];
  const base = runBaselineSimulation(ls);
  const snow = runPayoffSimulation(ls, 1000, "snowball");
  const aval = runPayoffSimulation(ls, 1000, "avalanche");
  expect(aval.totalInterest).toBeLessThanOrEqual(snow.totalInterest);
  expect(snow.totalInterest).toBeLessThan(base.totalInterest);
  expect(savings(snow, base)!.months).toBeGreaterThan(0);
  for (const p of [base, snow, aval]) expect(Math.abs(p.totalPaid - p.totalInterest - 740000)).toBeLessThanOrEqual(1);
});

test("a payment below the interest is reported, not shown as 0 months", () => {
  const bad = loan("bad", 100000, 12, 900);
  expect(calcRemainingMonths(bad)).toBe(NEVER);
  expect(calcTotalInterest(bad)).toBeNull();
  const base = runBaselineSimulation([bad, loan("ok", 1000, 0, 100)]);
  expect(base.unpaidLoans).toEqual(["bad"]);
  expect(savings(base, base)).toBeNull();
  // Freed money rescues it.
  expect(runPayoffSimulation([bad, loan("ok", 1000, 0, 500)], 0, "snowball").unpaidLoans).toEqual([]);
});

test("paid, frozen and empty loans stay out", () => {
  const p = runPayoffSimulation([loan("a", 100, 0, 50), loan("b", 100, 0, 50, { status: "frozen" }), loan("c", 0, 5, 50)], 0, "snowball");
  expect(p.loanResults.map((r) => r.loanId)).toEqual(["a"]);
  expect(runPayoffSimulation([], 0, "snowball").totalMonths).toBe(0);
});

test("dates", () => {
  expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
  expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  vi.setSystemTime(new Date("2026-03-01T00:30:00+02:00"));
  expect(today()).toBe("2026-03-01");
  expect(formatDate("2026-05-01")).toBe("מאי 2026");
  expect(formatDate("")).toBe("");
});

test("text from a loan name can't become code or a formula", () => {
  expect(escapeHtml(`<img src=x onerror="a('b')">`)).not.toMatch(/[<>"']/);
  expect(csvCell("=HYPERLINK(1)")).toBe(`"'=HYPERLINK(1)"`);
  expect(csvCell('a "b"')).toBe('"a ""b"""');
  expect(csvCell("-5.00", true)).toBe('"-5.00"');
});

/* ── Loans with a bank table. The right numbers come from the table itself or from a separate calculation. ── */

interface Kind { rate?: (k: number) => number; cpi?: number; fee?: number; step?: number; firstDays?: number; grace?: number; end?: "bullet" | "principal"; from?: string }
/** A made-up bank table, written from the definitions and rounded to the agora like a bank does. */
function bank(amount: number, n: number, kind: Kind = {}): ImportedPaymentRow[] {
  const { rate = () => 6, cpi = 0, fee = 0, step = 1, firstDays, grace = 0, end, from = "2026-02-10" } = kind;
  const r2 = (x: number) => Math.round(x * 100) / 100;
  let b = amount;
  return Array.from({ length: n }, (_, k) => {
    if (k > 0) b = r2(b * (1 + cpi / 1200));
    const r = (rate(k) * step) / 1200;
    const interest = r2(k === 0 && firstDays ? (b * rate(k) * firstDays) / 36500 : b * r);
    const usual = r2(b * r);
    const equal = r === 0 ? b / (n - k) : (b * r) / (1 - (1 + r) ** -(n - k));
    const principal = k === n - 1 ? b : k < grace || end === "bullet" ? 0 : end === "principal" ? r2(amount / n) : r2(equal - usual);
    b = r2(b - principal);
    return { date: addMonths(from, k * step), payment: r2(principal + interest + fee), principal, interest, balance: b, annualRate: rate(k) };
  });
}
const table = (id: string, rows: ImportedPaymentRow[], extra: Partial<Loan> = {}) =>
  atToday(loan(id, rows[0].balance! + rows[0].principal!, rows[0].annualRate!, rows[0].payment!, { importedSchedule: rows, useSchedule: true, ...extra }));
const sum = (rows: ImportedPaymentRow[], f: "interest" | "payment") => rows.reduce((t, r) => t + r[f]!, 0);

test.each<[string, number, number, Kind]>([
  ["equal payments", 300000, 120, {}],
  ["equal principal", 300000, 120, { end: "principal" }],
  ["everything at the end", 200000, 24, { end: "bullet" }],
  ["interest only at first", 200000, 60, { grace: 12 }],
  ["a rate that changes by date", 400000, 120, { rate: (k) => [4.5, 5.25, 6, 5.5][Math.min(3, Math.floor(k / 24))] }],
  ["linked to an index", 1000000, 240, { rate: () => 3, cpi: 2.5 }],
  ["insurance inside the payment", 1000000, 240, { rate: () => 5, fee: 120 }],
  ["a short first period", 1000000, 240, { rate: () => 5, firstDays: 10 }],
  ["payments every three months", 100000, 20, { step: 3 }],
  ["a loan that starts later", 100000, 24, { from: "2026-08-10" }],
  ["no interest", 24000, 24, { rate: () => 0 }],
])("without extra money the plan is the bank's own table: %s", (_, amount, n, kind) => {
  const rows = bank(amount, n, kind);
  const p = runBaselineSimulation([table("a", rows)]);
  expect(Math.abs(p.totalInterest - sum(rows, "interest"))).toBeLessThan(2);
  expect(Math.abs(p.totalPaid - sum(rows, "payment"))).toBeLessThan(2);
  expect(p.payoffDate.slice(0, 7)).toBe(rows[n - 1].date!.slice(0, 7));
  for (const a of p.monthlyActions.flatMap((m) => m.actions)) expect(Math.abs(a.payment - a.principal - a.interest - a.other)).toBeLessThan(0.01);
});

test("one big payment at the end is not money for every month after it", () => {
  const p = runPayoffSimulation([table("bullet", bank(100000, 3, { end: "bullet" })), loan("car", 300000, 5, 3000)], 0, "snowball");
  expect(p.monthlyActions.slice(0, 5).map((a) => Math.round(a.totalPayment))).toEqual([3500, 3500, 103500, 3500, 3500]);
  // Before: 6 months and a saving of 82,755.
  expect([p.totalMonths, p.totalInterest]).toEqual([107, 74235]);
});

test("a small last payment doesn't make the freed money small", () => {
  const rows = [["2026-01-10", 900, 940], ["2026-02-10", 900, 40], ["2026-03-10", 40, 0]].map(([date, payment, balance]) => ({ date, payment, principal: payment, interest: 0, balance, annualRate: 0 }) as ImportedPaymentRow);
  const p = runPayoffSimulation([table("a", rows), loan("b", 30000, 0, 600)], 0, "snowball");
  expect(p.totalMonths).toBe(21);
});

test("the dearest loan is chosen by the rates ahead, and avalanche never costs more than snowball", () => {
  const drops = table("a", bank(50000, 60, { rate: (k) => (k < 3 ? 6 : 1) }));
  const other = loan("b", 49000, 5, 600);
  const cheap = runPayoffSimulation([drops, other], 1500, "avalanche").totalInterest;
  expect(cheap).toBe(4244); // before: 6,350
  expect(cheap).toBeLessThanOrEqual(runPayoffSimulation([drops, other], 1500, "snowball").totalInterest);
});

test("more extra money never costs more, and the plan never spends more than there is", () => {
  const ls = [table("a", bank(200000, 90, { rate: (k) => 3 + (k % 40) / 10 })), table("b", bank(80000, 30, { cpi: 3, fee: 25 })), loan("c", 22000, 9.8, 900)];
  for (const way of ["snowball", "avalanche"] as const) {
    let before = Infinity;
    for (const extra of [0, 100, 500, 1500, 5000]) {
      const p = runPayoffSimulation(ls, extra, way);
      expect(p.totalPaid).toBeLessThanOrEqual(before);
      before = p.totalPaid;
    }
  }
});

test("everything owed is in the debt, and a finished table loan is paid", () => {
  expect(totalDebt([loan("a", 100, 0, 1), loan("b", 200, 0, 1, { status: "grace" }), loan("c", 300, 0, 1, { status: "paid" })])).toBe(300);
  const over = table("a", bank(1000, 3, { from: "2025-01-10" }));
  expect([over.status, over.currentBalance]).toEqual(["paid", 0]);
});

test("an old bank statement moves on to today", () => {
  expect([["2026-01-31", "2026-02-01"], ["2026-01-15", "2026-02-10"], ["2026-01-15", "2026-02-15"], ["2026-01-31", "2026-02-28"], ["2025-07-31", "2026-01-31"]].map(([a, b]) => wholeMonths(a, b))).toEqual([0, 0, 1, 1, 6]);
  expect(balanceAfter(12000, 0, 1000, 6)).toBe(6000);
  expect(Math.round(balanceAfter(100000, 12, 500, 10))).toBe(105231); // the debt grows when the payment is too small
  const l = loan("a", 12000, 0, 1000, { balanceDate: "2025-07-31" });
  expect(movedOn(l)).toMatchObject({ currentBalance: 6000, balanceDate: "2026-01-31" });
  // The days that are left over still count next time.
  expect(movedOn({ ...l, balanceDate: "2025-12-10" })).toMatchObject({ currentBalance: 11000, balanceDate: "2026-01-10" });
  expect(movedOn({ ...l, balanceDate: "2026-01-20" })).toBeNull();
});

test("changing the numbers of a loan with a bank table", () => {
  const l = table("a", bank(120000, 60, { from: "2025-06-10" }));
  const same = { currentBalance: l.currentBalance, annualInterestRate: l.annualInterestRate, monthlyPayment: l.monthlyPayment };
  expect(withNumbers(l, same)).toBe(l);
  const paid = withNumbers(l, { ...same, currentBalance: 50000 });
  expect(paid).toMatchObject({ useSchedule: true, ownBalance: 50000, currentBalance: 50000 });
  expect(runBaselineSimulation([paid]).totalMonths).toBeLessThan(runBaselineSimulation([l]).totalMonths);
  // Two payments later it went down by the table's payment, at the table's rate.
  const later = atToday(paid, "2026-03-20");
  const two = [0, 1].reduce((b) => b * 1.005 - l.monthlyPayment, 50000);
  expect(Math.abs(later.currentBalance - two)).toBeLessThan(1);
  expect(withNumbers(l, { ...same, monthlyPayment: 9000 })).toMatchObject({ useSchedule: false, monthlyPayment: 9000 });
});

test("a loan of more than 50 years ends, and one that never does is not given an end", () => {
  expect(calcRemainingMonths(loan("a", 100000, 6, 525))).toBeGreaterThan(600);
  expect(calcRemainingMonths(loan("a", 100000, 6, 500))).toBe(NEVER);
});

test("one missing or moved row doesn't turn a monthly loan into one paid every two months", () => {
  const rows = bank(40000, 36, { from: "2025-06-30" });
  const other = loan("b", 90000, 5, 700);
  const right = runPayoffSimulation([table("a", rows), other], 0, "snowball").totalMonths;
  expect(runPayoffSimulation([table("a", rows.filter((_, i) => i !== 3)), other], 0, "snowball").totalMonths).toBe(right);
  expect(runPayoffSimulation([table("a", rows.map((r, i) => (i === 10 ? { ...r, date: "2026-05-01" } : r))), other], 0, "snowball").totalMonths).toBe(right);
});

test("a loan paid every three months: its share of a month, and leaving the table", () => {
  const l = table("a", bank(100000, 20, { step: 3 }));
  expect(totalMonthlyPayment([l])).toBeCloseTo(l.monthlyPayment / 3, 2);
  const faster = withNumbers(l, { currentBalance: l.currentBalance, annualInterestRate: 6.1, monthlyPayment: l.monthlyPayment });
  expect(faster.monthlyPayment).toBeCloseTo(l.monthlyPayment / 3, 1);
  expect(runBaselineSimulation([faster]).totalMonths).toBeGreaterThan(55);
  // The whole loan at once is not a monthly payment either.
  const end = atToday(table("b", bank(100000, 3, { end: "bullet" })), "2026-03-20");
  vi.setSystemTime(new Date("2026-03-20T10:00:00+02:00"));
  expect(end.monthlyPayment).toBe(100500);
  expect(totalMonthlyPayment([end])).toBe(500);
});

test("a table that ends before the loan does goes on with its usual payment", () => {
  const cut = bank(100000, 60, { from: "2025-02-10" }).slice(0, 24);
  const l = table("a", cut);
  const later = atToday(l, "2027-05-20"); // the last row is January 2027
  expect(later.currentBalance).toBeCloseTo(balanceAfter(cut[23].balance!, 6, cut[22].payment!, 4), 1);
});

test("a loan has the same end everywhere, and gets no extra money before it starts", () => {
  const typed = loan("typed", 12000, 0, 1000);
  const soon = table("soon", bank(50000, 60, { from: "2026-01-31" }));
  const due = table("due", bank(50000, 60, { from: "2026-02-01" }));
  const later = table("later", bank(5000, 24, { from: "2026-09-10" }));
  const all = [typed, soon, due, later];
  const plan = runBaselineSimulation(all);
  const start = planStart(all);
  for (const l of all) expect(calcRemainingMonths(l, start)).toBe(plan.loanResults.find((r) => r.loanId === l.id)!.paidOffMonth);
  const extra = runPayoffSimulation(all, 2000, "snowball");
  const first = extra.monthlyActions.find((a) => a.actions.some((x) => x.loanId === "later" && x.payment > 0))!;
  expect(first.date.slice(0, 7) >= "2026-08").toBe(true);
  expect(atToday({ ...soon, status: "frozen" }, "2027-05-01").currentBalance).toBe(soon.currentBalance);
});

/* ── Optional: one-time payment, grace, early payment fees, prime and index ── */

const pay = (b: number, yearly: number, n: number) => (yearly === 0 ? b / n : (b * yearly) / 1200 / (1 - (1 + yearly / 1200) ** -n));
const free = (loans: Loan[], extra: number, options = {}) => runPayoffSimulation(loans, extra, "snowball", [], options);

test("without the new fields nothing changes", () => {
  const all = [loan("a", 50000, 5, 900, { rateType: "prime" }), table("b", bank(80000, 60)), loan("c", 9000, 9, 400, { rateType: "cpi" })];
  expect(free(all, 500, { primeChange: 0, indexYearly: 0, oneTime: { amount: 0, month: "2026-05" } })).toEqual(free(all, 500));
  expect(free(all, 500)).toMatchObject({ totalFees: 0, oneTimeLeft: 0 });
});

test("a one-time payment goes in by the order, and moves on when a loan ends", () => {
  const a = loan("a", 2000, 0, 100);
  const b = loan("b", 10000, 0, 1000);
  const p = free([a, b], 0, { oneTime: { amount: 5000, month: "2026-04" } }); // the third payment
  expect(p.monthlyActions[2].actions.map((x) => [x.loanId, x.payment])).toEqual([["a", 1800], ["b", 4300]]);
  expect(p.totalMonths).toBe(7);
  expect(p.oneTimeLeft).toBe(0);
  expect(free([a], 0, { oneTime: { amount: 5000, month: "2026-04" } }).oneTimeLeft).toBe(3300);
  for (const month of ["2025-12", "2040-01"]) expect(free([a, b], 0, { oneTime: { amount: 5000, month } })).toMatchObject({ oneTimeLeft: 5000, totalMonths: free([a, b], 0).totalMonths });
});

test("grace with a known end: only interest, or nothing and the debt grows", () => {
  const full = pay(100000, 6, 24);
  const g = loan("g", 100000, 6, full + 0.005, { status: "grace", graceEnd: "2027-02-10" }); // payments from month 13
  const p = runBaselineSimulation([g]);
  expect(p.totalMonths).toBe(36);
  expect(p.monthlyActions.slice(0, 12).every((m) => Math.abs(m.totalPayment - 500) < 1e-6)).toBe(true);
  expect(p.totalInterest).toBeCloseTo(12 * 500 + full * 24 - 100000, -1);
  const grown = 100000 * 1.005 ** 12;
  const n = loan("n", 100000, 6, pay(grown, 6, 24) + 0.005, { status: "grace", graceEnd: "2027-02-10", gracePays: "nothing" });
  expect(runBaselineSimulation([n])).toMatchObject({ totalMonths: 36 });
  expect(runBaselineSimulation([n]).monthlyActions[11].actions[0].balance).toBeCloseTo(grown, 4);
  expect([totalMonthlyPayment([g]), totalMonthlyPayment([n])]).toEqual([500, 0]);
  expect(calcRemainingMonths(g)).toBe(36);
  expect(runBaselineSimulation([{ ...g, graceEnd: undefined }]).totalMonths).toBe(0);
});

test("a typed balance in grace moves on by what is really paid", () => {
  const g = loan("g", 100000, 6, 5000, { status: "grace", graceEnd: "2026-01-20", balanceDate: "2025-10-25" }); // one of three payments is full
  expect(movedOn({ ...g, graceEnd: "2026-03-20" })).toBeNull();
  expect(movedOn(g)).toMatchObject({ status: "active", currentBalance: 95500, balanceDate: "2026-01-25" });
  expect(movedOn({ ...g, gracePays: "nothing" })!.currentBalance).toBeCloseTo(100000 * 1.005 ** 3 - 5000, 1);
});

test("a change in the prime rate moves the payment and keeps the end", () => {
  const flat = loan("f", 200000, 5, pay(200000, 5, 120), { rateType: "prime" });
  const p = runBaselineSimulation([flat], undefined, { primeChange: 1.5 });
  expect(p.monthlyActions[0].totalPayment).toBeCloseTo(pay(200000, 6.5, 120), 6);
  expect(p.monthlyActions[118].actions[0].balance).toBeGreaterThan(0);
  expect(p.totalInterest).toBeCloseTo(pay(200000, 6.5, 120) * 120 - 200000, -1);
  for (const kind of [{}, { end: "bullet" as const }]) {
    const t = { ...table("t", bank(200000, 60, { rate: () => 6, ...kind })), rateType: "prime" as const };
    const higher = table("t", bank(200000, 60, { rate: () => 7.25, ...kind }));
    const [a, b] = [runBaselineSimulation([t], undefined, { primeChange: 1.25 }), runBaselineSimulation([higher])];
    expect(a.totalMonths).toBe(b.totalMonths);
    expect(Math.abs(a.totalInterest - b.totalInterest)).toBeLessThanOrEqual(2);
  }
  expect(runBaselineSimulation([{ ...flat, rateType: "variable" }], undefined, { primeChange: 1.5 })).toEqual(runBaselineSimulation([flat]));
});

test("a rising index lifts the debt and the payments together", () => {
  const f = 1.03 ** (1 / 12);
  for (const l of [loan("c", 100000, 4, pay(100000, 4, 48) + 0.001, { rateType: "cpi" }), { ...table("c", bank(100000, 48, { rate: () => 4 })), rateType: "cpi" as const }]) {
    const p = runBaselineSimulation([l], undefined, { indexYearly: 3 });
    expect(p.totalMonths).toBe(48);
    const expected = Array.from({ length: 48 }, (_, i) => pay(100000, 4, 48) * f ** (i + 1)).reduce((a, b) => a + b, 0);
    expect(Math.abs(p.totalPaid - expected)).toBeLessThan(5);
    expect(p.totalPaid).toBeCloseTo(100000 + p.totalInterest + p.totalOther, -1);
  }
});

test("early payment fees and the smallest allowed payment", () => {
  const plain = loan("a", 100000, 6, 2000);
  const p = free([{ ...plain, prepayFee: 60, prepayPercent: 0.1 }], 1000);
  const rows = p.loanResults[0].monthlyRows;
  const paidFee = rows.reduce((t, r) => t + (r.fee ?? 0), 0);
  expect(p.totalFees).toBe(Math.round(paidFee));
  expect(p.totalOther).toBe(p.totalFees);
  expect(rows.every((r) => Math.abs(r.payment - r.principal - r.interest - r.other) < 1e-6)).toBe(true);
  // A fee for each payment makes it cheaper to pay once in a few months, and never every month here.
  expect(rows.filter((r) => r.fee).length).toBeLessThan(rows.length / 2);
  expect(p.totalPaid).toBeLessThan(runBaselineSimulation([plain]).totalPaid);
  // With a minimum the money is kept aside until it is enough.
  const m = free([{ ...plain, prepayMinPercent: 10 }], 1000);
  const first = m.monthlyActions.findIndex((a) => a.actions[0].isExtra);
  expect(m.monthlyActions[first - 1].kept).toBe(first * 1000);
  const r = m.loanResults[0].monthlyRows[first];
  expect((first + 1) * 1000).toBeGreaterThanOrEqual((r.balance + (first + 1) * 1000) * 0.1);
  expect(first * 1000).toBeLessThan((r.balance + (first + 1) * 1000) * 0.1 + 300);
  // Without interest nothing is saved, and with a high fee less than nothing.
  for (const l of [{ ...plain, annualInterestRate: 0, prepayFee: 60 }, { ...plain, prepayPercent: 40 }]) {
    expect(free([l], 1000, { oneTime: { amount: 9000, month: "2026-03" } })).toMatchObject({ totalPaid: runBaselineSimulation([l]).totalPaid, totalFees: 0, oneTimeLeft: 9000 });
  }
  // Every shekel set aside is used or was not needed any more.
  const spent = m.monthlyActions.reduce((t, a) => t + a.totalPayment, 0);
  expect(spent).toBeLessThanOrEqual(m.totalMonths * 3000 + 1e-6);
});

test("money that one loan can't take yet goes where it saves the most", () => {
  const big = loan("mortgage", 900000, 5, 6000, { prepayMinPercent: 10 });
  const car = loan("car", 60000, 4.9, 1500);
  const p = runPayoffSimulation([big, car], 1000, "avalanche");
  expect(p.monthlyActions[0].actions.find((a) => a.loanId === "car")!.isExtra).toBe(true);
  expect(p.totalPaid).toBeLessThanOrEqual(free([big, car], 1000).totalPaid);
});

test("the index in grace, before a loan starts, and beside a loan that is paid sooner", () => {
  const up = { indexYearly: 3 };
  const f = 1.03 ** (1 / 12);
  const total = (l: Loan, others: Loan[] = []) => runBaselineSimulation([l, ...others], undefined, up).loanResults.find((r) => r.loanId === l.id)!;
  const months = (n: number, first: number, amount: number) => Array.from({ length: n }, (_, i) => amount * f ** (first + i)).reduce((a, b) => a + b, 0);
  const full = pay(100000, 4, 120);
  const g = loan("g", 100000, 4, full + 0.001, { rateType: "cpi", status: "grace", graceEnd: "2028-02-10" });
  const r = total(g);
  expect(r.paidOffMonth).toBe(144);
  expect(r.monthlyRows[23].balance).toBeCloseTo(100000 * 1.03 ** 2, 2);
  expect(Math.abs(r.totalPaid - months(24, 1, 100000 * 0.04 / 12) - months(120, 25, full))).toBeLessThan(5);
  const t = (from: string) => ({ ...table("t", bank(100000, 120, { rate: () => 4, from })), rateType: "cpi" as const });
  for (const from of ["2026-02-10", "2026-05-10", "2027-01-10"]) expect(Math.abs(total(t(from)).totalPaid - months(120, 1, full))).toBeLessThan(5);
  const sooner = table("s", bank(2000, 6, { from: "2026-02-01" }));
  expect(Math.abs(total(t("2026-03-01"), [sooner]).totalPaid - months(120, 1, full))).toBeLessThan(5);
});

test("a prime change also covers a first quarter that is still ahead", () => {
  const t = (rate: number) => table("t", bank(400000, 40, { rate: () => rate, step: 3, from: "2026-04-20" }));
  const a = runBaselineSimulation([{ ...t(6), rateType: "prime" }], undefined, { primeChange: 2 });
  const b = runBaselineSimulation([t(8)]);
  expect(Math.abs(a.totalPaid - b.totalPaid)).toBeLessThan(5);
  expect(a.totalMonths).toBe(b.totalMonths);
});

test("one-time money that comes later this month joins the first payment", () => {
  const p = free([loan("a", 10000, 0, 1000)], 0, { oneTime: { amount: 4000, month: "2026-01" } });
  expect(p.monthlyActions[0].totalPayment).toBe(5000);
});
