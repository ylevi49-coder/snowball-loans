import { beforeEach, expect, test, vi } from "vitest";
import { parseJson, readBytes, sizeOf, takeRoom } from "@/lib/body";
import { movedOn } from "@/lib/editLoan";
import { parseDate } from "@/lib/importEngine";
import { balanceAfter, termsOf } from "@/lib/schedule";
import { parseLoans } from "@/lib/schemas";
import { MAX_MONTHS, runBaselineSimulation } from "@/lib/snowballEngine";
import { addMonths, isDay, today, wholeMonths } from "@/lib/utils";
import type { Loan } from "@/types";

const loan = (extra: object = {}) => ({ id: "a", name: "a", originalAmount: 100, currentBalance: 100, annualInterestRate: 5, monthlyPayment: 1, status: "active", priority: 0, startDate: "2025-01-01", ...extra }) as Loan;
const row = (date: string) => loan({ useSchedule: true, importedSchedule: [{ date, payment: 1 }] });
const BAD_DAYS = ["9e99-01-01", "-5e3-01-01", "-2e5-01-01", "9999-12-01", "x", "", "2026-13-01", "2026-1-1", "0001-01-01"];

test("only real days are saved", () => {
  for (const d of BAD_DAYS) {
    expect(isDay(d), d).toBe(false);
    expect(parseLoans([row(d)]), d).toBeNull();
    expect(parseLoans([loan({ balanceDate: d })]), d).toBeNull();
    expect(parseLoans([loan({ status: "grace", graceEnd: d })]), d).toBeNull();
  }
  expect(parseLoans([row("2050-02-31")])).not.toBeNull(); // a bank can write it, and it counts as the end of the month
  expect(parseLoans([loan({ balanceDate: "2026-01-31", graceEnd: "2090-01-10" })])).not.toBeNull();
  expect(parseDate("01/01/9999")).toBeNull();
  expect(parseDate("31/05/2026")).toBe("2026-05-31");
});

test("a wrong day that is already stored neither breaks nor holds up the calculation", () => {
  const started = performance.now();
  for (const d of BAD_DAYS) {
    expect(wholeMonths(d, today()), d).toBe(0);
    expect(movedOn(loan({ balanceDate: d })), d).toBeNull();
    expect(() => termsOf(row(d), addMonths(today(), 1)), d).not.toThrow();
  }
  const far = loan({ useSchedule: true, importedSchedule: [{ date: addMonths(today(), 1), payment: 1 }, { date: "9999-12-01", payment: 1 }] });
  expect(termsOf(far, addMonths(today(), 1)).settled).toBe(MAX_MONTHS + 1);
  expect(runBaselineSimulation([far]).monthlyActions.length).toBeLessThanOrEqual(MAX_MONTHS);
  expect(balanceAfter(100, 0, 0, 1e12)).toBe(100);
  expect(performance.now() - started).toBeLessThan(5000);
});

test("numbers in a table have limits, and don't get hundreds of digits in the database", () => {
  const table = (payment: number) => parseLoans([loan({ importedSchedule: [{ date: "2026-01-01", payment }] })]);
  expect(table(1e308)).toBeNull();
  expect(table(-1e11)).toBeNull();
  expect(table(1e-300)![0].importedSchedule![0].payment).toBe(0);
  expect(table(1234.56)![0].importedSchedule![0].payment).toBe(1234.56);
});

test("large requests at the same moment have to wait their turn", () => {
  const a1 = takeRoom("a", 14_500_000)!;
  const a2 = takeRoom("a", 14_500_000)!;
  expect(takeRoom("a", 10)).toBeNull(); // two for each person
  const b1 = takeRoom("b", 14_500_000)!;
  const b2 = takeRoom("b", 14_500_000)!;
  expect(takeRoom("c", 14_500_000)).toBeNull(); // no more room for everyone
  const small = takeRoom("c", 2000)!; // an ordinary save still gets in
  expect(small).toBeTruthy();
  a1(); a1(); // giving back twice counts once
  expect(takeRoom("a", 14_500_000)).toBeTruthy();
  expect(takeRoom("a", 10)).toBeNull();
  a2(); b1(); b2(); small();
});

const post = (body: BodyInit, headers: Record<string, string> = {}) => new Request("http://x/", { method: "POST", body, headers, duplex: "half" } as RequestInit);
test("a request that is too big, too slow or too full is not read", async () => {
  expect((await readBytes(post("hello"), 5))?.toString()).toBe("hello");
  expect(await readBytes(post("hello!"), 5)).toBeUndefined();
  expect(await readBytes(post("x", { "content-length": "99" }), 5)).toBeUndefined();
  const slow = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("{")); } });
  expect(await readBytes(post(slow), 100, 50)).toBeUndefined();
  expect(sizeOf(post("x"), 500)).toBe(500);
  expect(sizeOf(post("x", { "content-length": "7" }), 500)).toBe(7);
  expect(parseJson(Buffer.from("[{},{}]"), 3)).toEqual([{}, {}]);
  expect(parseJson(Buffer.from("[{},{},{}]"), 3)).toBeUndefined();
  expect(parseJson(Buffer.from("not json"), 3)).toBeUndefined();
});

const { me, saved, query } = vi.hoisted(() => ({ me: { id: "b", email: "b", isAdmin: false }, saved: [] as string[], query: { fn: async (_sql: string, _args: unknown[]): Promise<{ rows: object[] }> => ({ rows: [] }) } }));
vi.mock("@/lib/session", () => ({ currentUser: async () => me }));
vi.mock("@/lib/db", () => ({ db: () => ({ query: (s: string, a: unknown[]) => query.fn(s, a) }) }));
beforeEach(() => { saved.length = 0; vi.stubEnv("APP_URL", "http://x"); });

test("a tab of one account doesn't save into another account", async () => {
  query.fn = async (_s, a) => { saved.push(String(a[0])); return { rows: [{ version: "5" }] }; };
  const { PUT } = await import("@/app/api/loans/route");
  const put = (body: object) => PUT(new Request("http://x/api/loans", { method: "PUT", headers: { origin: "http://x" }, body: JSON.stringify(body) }));
  const other = await put({ loans: [loan()], version: "", userId: "a" });
  expect(other.status).toBe(409);
  expect(saved).toEqual([]);
  expect((await put({ loans: [loan()], version: "", userId: "b" })).status).toBe(200);
  expect((await put({ loans: [loan()], version: "" })).status).toBe(200); // a window from before this version
  expect(saved).toEqual(["b", "b"]);
});

test("a day without AI calls is refused before the file is read", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
  query.fn = async () => ({ rows: [{}] });
  const { POST } = await import("@/app/api/ai-pdf-extract/route");
  const req = new Request("http://x/api/ai-pdf-extract", { method: "POST", headers: { origin: "http://x" }, body: "{}" });
  expect((await POST(req)).status).toBe(429);
  expect(req.bodyUsed).toBe(false);
});
