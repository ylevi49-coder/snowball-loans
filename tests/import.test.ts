import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  buildLoans, findTables, guessMapping, loansFromDocument, parseCsv, parseDate, parseFile, parseNum, parseRate, type Cell,
} from "@/lib/importEngine";
import { parseLoans } from "@/lib/schemas";
import { SAMPLE_LOANS } from "@/lib/sampleLoans";
import { atToday, rateChanges } from "@/lib/schedule";
import { runBaselineSimulation, runPayoffSimulation } from "@/lib/snowballEngine";
import type { Loan } from "@/types";

beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-03-15T10:00:00Z") }); });
afterEach(() => { vi.useRealTimers(); });

const read = (rows: Cell[][], name = "") => run([{ name, rows }]);
function run(sheets: { name: string; rows: Cell[][] }[]) {
  const file = findTables(sheets);
  return { file, ...buildLoans(file, file.tables.map(guessMapping)) };
}
const full = (l: Partial<Loan>) => ({ id: "x", status: "active", priority: 0, notes: "", ...l }) as Loan;

/** A made-up bank table: the rate changes on the given months, and the payment is set again each time. */
function bankTable(amount: number, months: number, start: [number, number], rates: Record<number, number>) {
  const rows: { date: string; payment: number; principal: number; interest: number; balance: number; rate: number }[] = [];
  let balance = amount, rate = rates[0], payment = 0;
  for (let i = 0; i < months; i++) {
    if (rates[i] !== undefined) {
      rate = rates[i];
      const r = rate / 1200;
      payment = Math.round(((balance * r) / (1 - (1 + r) ** -(months - i))) * 100) / 100;
    }
    const interest = Math.round(balance * rate / 12) / 100;
    const principal = i === months - 1 ? balance : Math.round((payment - interest) * 100) / 100;
    balance = Math.round((balance - principal) * 100) / 100;
    const m = start[1] - 1 + i;
    rows.push({ date: `10/${String((m % 12) + 1).padStart(2, "0")}/${start[0] + Math.floor(m / 12)}`, payment: Math.round((principal + interest) * 100) / 100, principal, interest, balance, rate });
  }
  return rows;
}
const H = ["תאריך", "קרן", "ריבית", "סה\"כ תשלום", "יתרה"];
const cells = (t: ReturnType<typeof bankTable>) => t.map((r): Cell[] => [r.date, r.principal, r.interest, r.payment, r.balance]);
const prime = bankTable(300000, 60, [2025, 1], { 0: 6, 10: 5.5, 25: 5 });
const variable = bankTable(450000, 120, [2024, 6], { 0: 4.2, 60: 5.1 });

test("two tracks with changing rates in one sheet both come in whole", () => {
  const { loans, unread } = read([
    ["לוח סילוקין"], ["מסלול 1: פריים"], H, ...cells(prime), ["סה\"כ", prime.reduce((s, r) => s + r.principal, 0), prime.reduce((s, r) => s + r.interest, 0), "", ""],
    [], ["מסלול 2: משתנה כל 5"], H, ...cells(variable),
  ]);
  expect(unread).toEqual([]);
  expect(loans.map((l) => [l.loan.name, l.loan.importedSchedule!.length, l.warnings])).toEqual([
    ["מסלול 1: פריים", 60, []], ["מסלול 2: משתנה כל 5", 120, []],
  ]);
  const a = loans[0].loan;
  expect(a.rateType).toBe("variable");
  expect(a.originalAmount).toBe(300000);
  expect(a.currentBalance).toBe(prime[14].balance); // 10 March 2026 is the 15th payment
  expect(a.annualInterestRate).toBeCloseTo(5.5, 1);
  expect(rateChanges(a.importedSchedule!).map((c) => c.date)).toEqual(["2025-11-10", "2027-02-10"]);
});

test("the plan follows the bank's changing rates and payments to the last month", () => {
  const { loans } = read([H, ...cells(prime)]);
  const plan = runBaselineSimulation([full(loans[0].loan)]);
  expect(plan.totalMonths).toBe(45);
  expect(plan.unpaidLoans).toEqual([]);
  expect(Math.abs(plan.totalInterest - prime.slice(15).reduce((s, r) => s + r.interest, 0))).toBeLessThan(15);
  const faster = runPayoffSimulation([full(loans[0].loan)], 1000, "snowball");
  expect(faster.totalMonths).toBeLessThan(45);
  expect(faster.totalInterest).toBeLessThan(plan.totalInterest);
});

test("a saved loan moves on with its table as time passes", () => {
  const { loans } = read([H, ...cells(prime)]);
  const later = atToday(full(loans[0].loan), "2027-03-20");
  expect(later.currentBalance).toBe(prime[26].balance);
  expect(later.annualInterestRate).toBeCloseTo(5, 1);
  expect(atToday({ ...full(loans[0].loan), useSchedule: false }, "2027-03-20").currentBalance).toBe(prime[14].balance);
});

test("tables side by side, on several sheets, or split by a track column", () => {
  const side = cells(prime).map((r, i) => [...r, "", ...cells(variable)[i]]);
  const a = read([["מסלול א", "", "", "", "", "", "מסלול ב"], [...H, "", ...H], ...side]);
  expect(a.loans.map((l) => [l.loan.name, l.loan.importedSchedule!.length])).toEqual([["מסלול א", 60], ["מסלול ב", 60]]);

  const wide = cells(prime).map((r, i) => [...r, ...cells(variable)[i].slice(1)]);
  const w = read([["", "פריים", "", "", "", "משתנה"], [...H, ...H.slice(1)], ...wide]);
  expect(w.loans.map((l) => [l.loan.name, l.loan.importedSchedule!.length, l.loan.importedSchedule![59].balance])).toEqual([["פריים", 60, 0], ["משתנה", 60, variable[59].balance]]);
  expect(read([[...H, ...H.slice(1)], ...wide]).loans[0].warnings.join()).toContain("לא נכנסו");

  const b = run([{ name: "פריים", rows: [H, ...cells(prime)] }, { name: "משתנה", rows: [H, ...cells(variable)] }]);
  expect(b.loans.map((l) => [l.loan.name, l.loan.importedSchedule!.length])).toEqual([["פריים", 60], ["משתנה", 120]]);

  const c = read([["מסלול", ...H], ...cells(prime).map((r) => ["פריים", ...r]), ...cells(variable).map((r) => ["משתנה", ...r])]);
  expect(c.loans.map((l) => [l.loan.name, l.loan.importedSchedule!.length, l.warnings])).toEqual([["פריים", 60, []], ["משתנה", 120, []]]);
});

test("a table that goes on over pages is one loan, and a new start without a title is another", () => {
  const p = cells(prime);
  const pages = read([["פריים"], H, ...p.slice(0, 25), ["עמוד 1 מתוך 3"], H, ...p.slice(25, 50), [], ["עמוד 2 מתוך 3"], H, ...p.slice(50)]);
  expect(pages.loans.map((l) => [l.loan.importedSchedule!.length, l.warnings])).toEqual([[60, []]]);
  expect(pages.unread).toEqual([]);
  const two = read([H, ...p, [], H, ...cells(variable)]);
  expect(two.loans.map((l) => [l.loan.name, l.loan.importedSchedule!.length])).toEqual([["הלוואה מיובאת", 60], ["הלוואה מיובאת (2)", 120]]);
});

test("a rate column, a rate change list, and a balance written before the payment", () => {
  const h = ["מועד תשלום", "יתרת פתיחה", "קרן", "ריבית", "שיעור ריבית שנתי"];
  const withRate = read([h, ...prime.map((r) => [r.date, Math.round((r.balance + r.principal) * 100) / 100, r.principal, r.interest, r.rate / 100])]);
  const l = withRate.loans[0];
  expect(l.warnings).toEqual([]);
  expect(l.loan.importedSchedule!.map((r) => r.annualRate)).toEqual(prime.map((r) => r.rate));
  expect(l.loan.importedSchedule!.map((r) => r.balance)).toEqual(prime.map((r) => r.balance));

  const list = read([["הלוואת פריים"], H, ...cells(prime), [], ["שינויי ריבית"], ["תאריך שינוי", "ריבית שנתית"], ["10/01/2025", "6%"], ["10/11/2025", "5.5%"], ["10/02/2027", "5%"]]);
  expect(list.unread).toEqual([]);
  expect(list.loans).toHaveLength(1);
  expect(list.loans[0].loan.importedSchedule!.map((r) => r.annualRate)).toEqual(prime.map((r) => r.rate));
});

test("details between the tables don't become payments", () => {
  const { loans, unread } = read([
    ["מסלול פריים"], ["סכום מקורי", 300000], ["מרווח", "0.5%"], H, ...cells(prime), [],
    ["מסלול משתנה"], ["סכום מקורי", 450000], ["תאריך התחלה", "10/06/2024"], H, ...cells(variable), [], ["הופק בתאריך", "15/03/2026"],
  ]);
  expect(loans.map((l) => [l.loan.name, l.loan.originalAmount, l.loan.importedSchedule!.length, l.warnings])).toEqual([["מסלול פריים", 300000, 60, []], ["מסלול משתנה", 450000, 120, []]]);
  expect(unread).toHaveLength(1);
});

test("what is missing or unreadable is said, never dropped in silence", () => {
  const p = cells(prime);
  const say = (rows: Cell[][]) => { const r = read(rows); return [...r.loans.flatMap((l) => l.warnings), ...r.unread.map((u) => u.text)].join("\n"); };
  expect(say([H, ...p.slice(0, 40)])).toContain("הטבלה נגמרת ביתרה");
  expect(say([H, ...p.slice(0, 20), ...p.slice(23)])).toContain("חסרים חודשים");
  expect(say([H, ...p.slice(0, 5), ["10/06/2025", "ראה הערה", 1, 2, 3], ...p.slice(6)])).toContain("לא נקראו");
  expect(say([H, ...p.slice(0, 30), ["הריבית עודכנה לפי בנק ישראל"], ...p.slice(30)])).toContain("הריבית עודכנה");
  expect(say([H, ...p.slice(1), ["סה\"כ", 300000, "", "", ""]])).toContain("ובקובץ כתוב 300,000");
  expect(say([H, ...p, [], ["קוד", "ערך"], ["א", 5], ["ב", 7]])).not.toBe("");
  expect(say([["תאריך", "קרן", "ריבית", "יתרה"], ...[...prime, ...variable].map((r) => [r.date, r.principal, r.interest, r.balance])])).toContain("יותר ממסלול אחד");
});

test("a plain list of loans", () => {
  const { loans, unread } = read([["דוח הלוואות"], ["שם", null, "יתרה", "ריבית", "תשלום חודשי"], ["רכב", "x", 5000, "5.2%", 300], ["בית", null, "650,000", 0.045, 4200], ["ישנה", null, null, null, 100]]);
  expect(loans.map((l) => [l.loan.name, l.loan.currentBalance, l.loan.annualInterestRate, l.loan.monthlyPayment])).toEqual([["רכב", 5000, 5.2, 300], ["בית", 650000, 4.5, 4200]]);
  expect(unread[0].text).toContain("ישנה");
});

test("csv, and Hebrew csv saved by old Excel", async () => {
  expect(parseCsv('\uFEFFשם;יתרה\r\n"א;ב ""ג""";1,000\r\n')).toEqual([["שם", "יתרה"], ['א;ב "ג"', "1,000"]]);
  // "שם,יתרה" and "רכב,500" in windows-1255
  const bytes = Uint8Array.from([0xf9, 0xed, 0x2c, 0xe9, 0xfa, 0xf8, 0xe4, 0x0a, 0xf8, 0xeb, 0xe1, 0x2c, 0x35, 0x30, 0x30]);
  const t = (await parseFile(new File([bytes], "a.csv"))).tables[0];
  expect([t.headers, t.rows]).toEqual([["שם", "יתרה"], [["רכב", "500"]]]);
});

test("numbers, rates and dates", () => {
  expect(["1,234.50", "₪900", "(12.5)", "12.5-", "-3", "300 ש\"ח"].map(parseNum)).toEqual([1234.5, 900, -12.5, -12.5, -3, 300]);
  expect(["10/01/2025", "5 שנים", "", "פריים 6"].map(parseNum)).toEqual([null, null, null, null]);
  expect(["0.045", "4.5%", "0.2%", "0.9"].map(parseRate)).toEqual([4.5, 4.5, 0.2, 0.9]);
  expect(["31/05/2026", "1.2.26", "05/2026", "13/13/2026"].map(parseDate)).toEqual(["2026-05-31", "2026-02-01", "2026-05-01", null]);
});

test("a real Excel file with two sheets, dates and percent cells", async () => {
  vi.useRealTimers();
  const bytes = readFileSync(new URL("./files/bank.xlsx", import.meta.url));
  const file = await parseFile(new File([bytes], "bank.xlsx"));
  expect(file.tables.map((t) => [t.title, t.headers, t.rows.length])).toEqual([
    ["דוח מהבנק", ["תאריך", "יתרה", "ריבית", "תשלום"], 4], ["מסלול ב", ["תאריך", "קרן", "ריבית", "יתרה"], 3],
  ]);
  expect(file.tables[0].rows[2]).toEqual(["2026-03-01", "9100", "0.0615", "495.5"]);
  await expect(parseFile(new File([Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0])], "old.xls"))).rejects.toThrow("xlsx");
});

test("a document read by AI passes the same checks", () => {
  const rows = prime.map((r) => [r.date, r.payment, r.principal, r.interest, r.balance, r.rate]);
  const doc = { name: "פריים", notes: "", rowsInDocument: 60, originalAmount: 300000 };
  const ok = loansFromDocument({ loans: [{ ...doc, rows }], unread: [] });
  expect(ok.loans[0].warnings).toEqual([]);
  expect(ok.loans[0].loan.currentBalance).toBe(prime[14].balance);
  const cut = loansFromDocument({ loans: [{ ...doc, rows: rows.slice(0, 30) }], unread: ["עמוד 4 מטושטש"] });
  expect(cut.loans[0].warnings.join()).toContain("במסמך 60 שורות תשלום ונקראו 30");
  expect(cut.unread).toHaveLength(1);
});

test("only valid loan lists are accepted, with the whole table", () => {
  const { loans } = read([H, ...cells(variable)]);
  const saved = parseLoans([{ ...full(loans[0].loan), startDate: "2024-06-10" }]);
  expect(saved![0].importedSchedule).toHaveLength(120);
  expect(saved![0].useSchedule).toBe(true);
  expect(parseLoans(SAMPLE_LOANS)).toHaveLength(3);
  expect(parseLoans([SAMPLE_LOANS[0], SAMPLE_LOANS[0]])).toBeNull();
  expect(parseLoans([{ ...SAMPLE_LOANS[0], currentBalance: "5" }])).toBeNull();
  expect(parseLoans({})).toBeNull();
});
