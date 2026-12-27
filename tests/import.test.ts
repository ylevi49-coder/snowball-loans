import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  buildLoans, findTables, guessMapping, loansFromDocument, parseCsv, parseDate, parseFile, parseNum, type Cell,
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
  expect([a.rateType, a.rateMin! < a.rateMax!]).toEqual(["prime", true]);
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
  expect(say([H, ...p.slice(0, 5), ["10/06/2025", "ראה הערה", 1, 2, 3], ...p.slice(6)])).toContain("לא נקרא,");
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

/* ── Found in the review of 27 December 2026 ── */

const rowsOf = (l: { loan: Partial<Loan> }) => l.loan.importedSchedule!;

test("a table with only future payments starts from its own balance, not from the original amount", () => {
  const ahead = bankTable(200000, 40, [2026, 4], { 0: 5 });
  const { loans } = read([["סכום מקורי", 300000], H, ...cells(ahead)]);
  expect(loans[0].loan).toMatchObject({ originalAmount: 300000, currentBalance: 200000 });
  expect(atToday(full(loans[0].loan)).currentBalance).toBe(200000);
});

test("a mortgage report with an end date is a list of loans", () => {
  const { loans, unread } = read([
    ["דוח יתרות לסילוק"], ["שם הלווה", "ישראל ישראלי"], ["תאריך הדוח", "15/03/2026"],
    ["מספר מסלול", "סוג מסלול", "סכום מקורי", "יתרת קרן", "יתרה בפיגור", "ריבית שנתית", "ריבית מתואמת", "תשלום חודשי", "תאריך סיום"],
    ["1", "פריים", 300000, 250000, 0, "5.5%", "5.64%", 2300, "10/05/2040"], ["2", "קבועה", 400000, 380000, 0, "4.2%", "4.28%", 2600, "10/05/2045"], ["ס\"ה", "", 700000, 630000, 0, "", "", 4900, ""],
  ]);
  expect(loans.map((l) => [l.loan.name, l.loan.currentBalance, l.loan.annualInterestRate, l.loan.monthlyPayment, l.warnings])).toEqual([["פריים", 250000, 5.5, 2300, []], ["קבועה", 380000, 4.2, 2600, []]]);
  expect(unread).toEqual([]);
});

test("dates in other forms, and a clear message when they can't be read", () => {
  expect(["ינואר 2025", "10 במרץ 2025", "ינו' 25", "01/25", "2025/01/10", "10/01/2025 00:00:00", "1.25", "2025"].map(parseDate)).toEqual(["2025-01-01", "2025-03-10", "2025-01-01", "2025-01-01", "2025-01-10", "2025-01-10", null, null]);
  const serial = read([H, ...prime.map((r, i) => [45667 + Math.round(i * 30.4375), r.principal, r.interest, r.payment, r.balance])]);
  expect([serial.loans.length, rowsOf(serial.loans[0])[0].date]).toEqual([1, "2025-01-10"]);
  const bad = read([H, ...prime.map((r, i) => [`תשלום ${i}`, r.principal, r.interest, r.payment, r.balance])]);
  expect(bad.loans).toEqual([]);
  expect(bad.unread[0].text).toContain("לא הצלחתי לקרוא את התאריכים");
});

test("amounts written with a minus, and shekels in words", () => {
  const { loans } = read([H, ...prime.map((r) => [r.date, `\u200e-${r.principal}`, `${r.interest}-`, `−${r.payment} ש״ח`, `-${r.balance} NIS`])]);
  expect(loans[0].warnings).toEqual([]);
  expect(loans[0].loan.currentBalance).toBe(prime[14].balance);
});

test("the right column, also when others look like it", () => {
  const h = ["תאריך", "קרן", "ריבית", "הצמדת ריבית", "עמלות", "ביטוח", "סה\"כ לתשלום", "קרן בלתי מסולקת"];
  const { file, loans } = read([h, ...prime.map((r) => [r.date, r.principal, r.interest, 3, 5, 40, r.payment + 48, r.balance])]);
  const m = guessMapping(file.tables[0]);
  expect(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, h[v!]]))).toEqual({ paymentDate: "תאריך", principalAmount: "קרן", monthlyInterestAmount: "ריבית", monthlyPayment: "סה\"כ לתשלום", currentBalance: "קרן בלתי מסולקת" });
  expect(loans[0].loan.annualInterestRate).toBeCloseTo(5.5, 1);
  // Small interest payments of a small loan, with a fee inside the payment, are not a rate of 25%.
  const small = bankTable(5000, 24, [2025, 1], { 0: 6 });
  const s = read([["תאריך", "קרן", "ריבית", "עמלה", "תשלום", "יתרה"], ...small.map((r) => [r.date, r.principal, r.interest, 5, r.payment + 5, r.balance])]);
  expect(s.loans[0].loan.annualInterestRate).toBeCloseTo(6, 1);
  // Amounts with linkage win over the same amounts without it.
  const linked = read([["תאריך", "קרן", "קרן צמודה", "ריבית", "ריבית צמודה", "תשלום", "תשלום צמוד", "יתרה", "יתרה צמודה"], ...prime.map((r) => [r.date, r.principal, r.principal * 1.05, r.interest, r.interest * 1.05, r.payment, r.payment * 1.05, r.balance, r.balance * 1.05])]);
  expect(linked.loans[0].loan.currentBalance).toBeCloseTo(prime[14].balance * 1.05, 0);
});

test("a rate column is read as a whole: 0.2 beside 4.5 is 0.2%", () => {
  const rates = (...v: Cell[]) => read([["הלוואה", "יתרה", "ריבית", "תשלום חודשי"], ...v.map((r, i): Cell[] => [`ה${i}`, 1000, r, 50])]).loans.map((l) => l.loan.annualInterestRate);
  expect(rates(0.2, 4.5)).toEqual([0.2, 4.5]);
  expect(rates(0.045, 0.062)).toEqual([4.5, 6.2]);
  expect(rates("4.5%", "0.2%")).toEqual([4.5, 0.2]);
  const p = read([["הלוואה", "יתרה", "ריבית", "תשלום חודשי"], ["רכב", 40000, "פריים + 1.5%", 900], ["אחרת", 1000, "9.8%", 50]]).loans;
  expect(p[0].notes!.annualInterestRate).toContain("פריים ועוד המרווח");
  expect(p[0].loan.annualInterestRate).toBeUndefined();
  expect(p[1].loan.annualInterestRate).toBe(9.8);
});

test("missing balances and interest are worked out, never taken as zero", () => {
  const near = (l: Partial<Loan>, months: number) => {
    const p = runBaselineSimulation([full(l)]);
    expect(p.totalMonths).toBe(months);
    expect(Math.abs(p.totalInterest - prime.slice(15).reduce((s, r) => s + r.interest, 0))).toBeLessThan(15);
  };
  near(read([["תאריך", "תשלום", "יתרה"], ...prime.map((r) => [r.date, r.payment, r.balance])]).loans[0].loan, 45);
  const none = read([["תאריך", "קרן", "ריבית"], ...prime.map((r) => [r.date, r.principal, r.interest])]).loans[0];
  near(none.loan, 45);
  expect(none.warnings.join()).toContain("חישבתי אותה");
  const hole = read([H, ...prime.map((r, i) => [r.date, r.principal, r.interest, r.payment, i === 14 ? "" : r.balance])]).loans[0];
  expect(hole.loan.currentBalance).toBeCloseTo(prime[14].balance, 1);
  const unknown = read([["תאריך", "תשלום", "קרן"], ["10/01/2026", 100, 90], ["10/02/2026", 100, ""], ["10/03/2026", 100, 91], ["10/04/2026", 100, 92]]).loans[0];
  expect(unknown.loan.currentBalance).toBeUndefined();
  expect(unknown.warnings.join()).toContain("לא מצאתי את היתרה");
});

test("a balance from before the payment, also when every payment is the same", () => {
  const { loans } = read([["תאריך", "קרן", "ריבית", "יתרה לפני תשלום"], ...Array.from({ length: 12 }, (_, i): Cell[] => [`10/${String((i % 12) + 1).padStart(2, "0")}/2027`, 1000, 0, 12000 - 1000 * i])]);
  expect(loans[0].loan.currentBalance).toBe(12000);
  expect(loans[0].warnings).toEqual([]);
  expect(runBaselineSimulation([full(loans[0].loan)]).totalPaid).toBe(12000);
});

test("payments every three months show the yearly rate, not three times it", () => {
  let b = 100000;
  const rows = Array.from({ length: 20 }, (_, i): Cell[] => { const m = 3 + i * 3; const interest = b * 0.015; b -= 5000; return [`10/${String((m % 12) + 1).padStart(2, "0")}/${2026 + Math.floor(m / 12)}`, 5000, interest, b]; });
  const l = read([["תאריך", "קרן", "ריבית", "יתרה"], ...rows]).loans[0].loan;
  expect(l.annualInterestRate).toBeCloseTo(6, 1);
  const p = runBaselineSimulation([full(l)]);
  expect([p.totalInterest, p.payoffDate.slice(0, 7)]).toEqual([15750, "2031-01"]);
});

test("tables beside each other that start in different rows, or with nothing between them", () => {
  const p = cells(prime);
  const v = cells(variable);
  const low = read([["פריים"], H, ...p.map((r, i): Cell[] => (i === 1 ? [...r, "", "משתנה"] : i === 2 ? [...r, "", ...H] : i > 2 ? [...r, "", ...v[i - 3]] : r))]);
  expect(low.loans.map((l) => [l.loan.name, rowsOf(l).length])).toEqual([["פריים", 60], ["משתנה", 57]]);
  const tight = read([["פריים", "", "", "", "", "משתנה"], [...H, ...H], ...p.map((r, i) => [...r, ...v[i]])]);
  expect(tight.loans.map((l) => [l.loan.name, rowsOf(l).length])).toEqual([["פריים", 60], ["משתנה", 60]]);
});

test("rows of numbers between two tables are reported", () => {
  const r = read([["פריים"], H, ...cells(prime), ["", "", "חוב פיגורים", 5000, ""], ["משתנה"], H, ...cells(variable)]);
  expect(r.unread.map((u) => u.text).join()).toContain("5000");
  expect(r.loans[1].loan.name).toBe("משתנה");
});

test("a table linked to the index is followed without a false alarm", () => {
  let b = 100000;
  const rows = Array.from({ length: 60 }, (_, i): Cell[] => { b *= 1.002; const interest = Math.round(b * 0.0025 * 100) / 100; const principal = Math.round((b / (60 - i)) * 100) / 100; b = Math.round((b - principal) * 100) / 100; return [`10/${String((i % 12) + 1).padStart(2, "0")}/${2027 + Math.floor(i / 12)}`, principal, interest, b]; });
  const { loans } = read([["תאריך", "קרן", "ריבית", "יתרה"], ...rows]);
  expect(loans[0].warnings).toEqual([]);
  expect(loans[0].loan.rateType).toBe("cpi");
  const p = runBaselineSimulation([full(loans[0].loan)]);
  expect(Math.abs(p.totalPaid - rows.reduce((s, r) => s + (r[1] as number) + (r[2] as number), 0))).toBeLessThan(5);
  expect(p.totalOther).toBeGreaterThan(1000);
});

test("numbers that the AI copied as text are read", () => {
  const rows = prime.map((r) => [r.date, r.payment.toLocaleString("en"), r.principal.toLocaleString("en"), String(r.interest), r.balance, `${r.rate}%`]);
  const { loans } = loansFromDocument({ loans: [{ name: "פריים", notes: "", rowsInDocument: 60, rows }], unread: [] });
  expect(loans[0].warnings).toEqual([]);
  expect(loans[0].loan.currentBalance).toBe(prime[14].balance);
});

test("the number of a payment is not its amount, and payments left are not the balance", () => {
  const map = (h: string[], f: (r: (typeof prime)[number], i: number) => Cell[]) => { const { file, loans } = read([h, ...prime.map(f)]); const m = guessMapping(file.tables[0]); return { loans, at: (k: keyof typeof m) => h[m[k]!] }; };
  const a = map(["תשלום מס'", "תאריך", "קרן", "ריבית", "סה\"כ", "יתרת תשלומים", "יתרת קרן"], (r, i) => [i + 1, r.date, r.principal, r.interest, r.payment, 60 - i, r.balance]);
  expect([a.at("monthlyPayment"), a.at("currentBalance")]).toEqual(["סה\"כ", "יתרת קרן"]);
  const b = map(["תשלום", "תאריך", "קרן", "ריבית", "סה\"כ", "יתרה"], (r, i) => [i + 1, r.date, r.principal, r.interest, r.payment, r.balance]);
  expect(b.at("monthlyPayment")).toBe("סה\"כ");
  expect(b.loans[0].warnings).toEqual([]);
});

test("a list of loans with a payment date stays a list", () => {
  const { loans } = read([["סוג מסלול", "מועד תשלום", "יתרה", "ריבית", "תשלום חודשי"], ["קבועה", "10/04/2026", 300000, "4%", 2000], ["פריים", "10/04/2026", 500000, "5%", 3000], ["קבועה", "15/04/2026", 100000, "4.5%", 900]]);
  expect(loans.map((l) => [l.loan.name, l.loan.currentBalance])).toEqual([["קבועה", 300000], ["פריים", 500000], ["קבועה (2)", 100000]]);
});

test("ordinary bank tables come in without a warning to click away", () => {
  const p = cells(prime);
  const quiet = (rows: Cell[][]) => read(rows).loans.map((l) => [l.loan.useSchedule, l.loan.currentBalance, l.warnings]);
  const right = [[true, prime[14].balance, []]];
  expect(quiet([H, ["10/12/2024", "", "", "", 300000], ...p])).toEqual(right); // the day the money was given
  expect(quiet([H, ...p.map((r, i) => (i === 59 ? [...r.slice(0, 4), "-"] : r))])).toEqual(right);
  expect(quiet([H, ...p.map((r, i) => (i === 4 ? ["11/05/2025", ...r.slice(1)] : i === 7 ? ["31/07/2025", ...r.slice(1)] : r))])).toEqual(right); // moved over a weekend
  expect(quiet([H, ...p.slice(0, 12), ["סה\"כ 2025", 1, 2, 3, ""], ...p.slice(12)])).toEqual(right);
  let b = 100000;
  const grace = Array.from({ length: 24 }, (_, i): Cell[] => { const interest = Math.round(b / 2) / 100; const principal = i < 6 ? 0 : i === 23 ? b : Math.round((b / (24 - i)) * 100) / 100; b = Math.round((b - principal + (i < 6 ? interest : 0)) * 100) / 100; return [`10/${String((i % 12) + 1).padStart(2, "0")}/${2027 + Math.floor(i / 12)}`, principal, interest, i < 6 ? 0 : principal + interest, b]; });
  expect(read([H, ...grace]).loans[0].warnings).toEqual([]);
});

test("one table with a value date in the middle is one loan", () => {
  const { loans } = read([["תאריך", "קרן", "ריבית", "תאריך ערך", "תשלום", "יתרה"], ...prime.map((r) => [r.date, r.principal, r.interest, r.date, r.payment, r.balance])]);
  expect(loans).toHaveLength(1);
});
