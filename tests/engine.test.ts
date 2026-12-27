import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runBaselineSimulation, runPayoffSimulation, savings } from "@/lib/snowballEngine";
import { calcRemainingMonths, calcTotalInterest, NEVER } from "@/lib/loanEngine";
import { addMonths, csvCell, escapeHtml, formatDate, today } from "@/lib/utils";
import type { Loan } from "@/types";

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
  expect(p.payoffDate).toBe("2026-04-30");
  expect(p.monthlyActions.map((a) => a.date)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]);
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
