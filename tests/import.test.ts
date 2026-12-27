import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { applyMapping, parseCsv, parseDate, parseFile, parseRate, tableFromRows } from "@/lib/importEngine";
import { parseLoans } from "@/lib/schemas";
import { SAMPLE_LOANS } from "@/lib/sampleLoans";

beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-03-15T10:00:00Z") }); });
afterEach(() => { vi.useRealTimers(); });

test("an empty header column does not shift the values", () => {
  const t = tableFromRows([["דוח הלוואות", null, null], ["שם", null, "יתרה"], ["רכב", "x", 5000]]);
  expect(t.rawData).toEqual([{ שם: "רכב", יתרה: "5000" }]);
});

test("two columns with the same name both survive", () => {
  expect(tableFromRows([["סכום", "סכום"], [1, 2]]).headers).toEqual(["סכום", "סכום (2)"]);
});

test("csv", () => {
  expect(parseCsv('\uFEFFשם;יתרה\r\n"א;ב ""ג""";1,000\r\n')).toEqual([["שם", "יתרה"], ['א;ב "ג"', "1,000"]]);
});

test("Hebrew csv saved by old Excel", async () => {
  // "שם,יתרה" and "רכב,500" in windows-1255
  const bytes = Uint8Array.from([0xf9, 0xed, 0x2c, 0xe9, 0xfa, 0xf8, 0xe4, 0x0a, 0xf8, 0xeb, 0xe1, 0x2c, 0x35, 0x30, 0x30]);
  const t = await parseFile(new File([bytes], "a.csv"));
  expect(t.rawData).toEqual([{ שם: "רכב", יתרה: "500" }]);
});

test("rates and dates", () => {
  expect(parseRate("0.045")).toBe(4.5);
  expect(parseRate("4.5%")).toBe(4.5);
  expect(parseRate("0.2%")).toBe(0.2);
  expect(parseRate("0.9")).toBe(0.9);
  expect(parseDate("31/05/2026")).toBe("2026-05-31");
  expect(parseDate("1.2.26")).toBe("2026-02-01");
  expect(parseDate("13/13/2026")).toBeNull();
});

test("a payment table uses the balance of today, not of the first row", () => {
  const rows = [
    ["01/01/2026", "10,000", "50", "450"],
    ["01/02/2026", "9,550", "47.75", "450"],
    ["01/03/2026", "9,100", "45.5", "450"],
    ["01/04/2026", "8,650", "43.25", "450"],
  ];
  const { rawData } = tableFromRows([["תאריך", "יתרה", "ריבית", "קרן"], ...rows]);
  const [loan] = applyMapping(rawData, { paymentDate: "תאריך", currentBalance: "יתרה", monthlyInterestAmount: "ריבית", principalAmount: "קרן" });
  expect(loan.currentBalance).toBe(9100);
  expect(loan.originalAmount).toBe(10000);
  expect(loan.monthlyPayment).toBe(495.5);
  expect(loan.annualInterestRate).toBeCloseTo(6);
  expect(loan.importedSchedule).toHaveLength(4);
});

test("only valid loan lists are accepted", () => {
  expect(parseLoans(SAMPLE_LOANS)).toHaveLength(3);
  expect(parseLoans([SAMPLE_LOANS[0], SAMPLE_LOANS[0]])).toBeNull();
  expect(parseLoans([{ ...SAMPLE_LOANS[0], currentBalance: "5" }])).toBeNull();
  expect(parseLoans({})).toBeNull();
});

test("a real Excel file: title row, empty column, dates and percent cells", async () => {
  vi.useRealTimers();
  const bytes = readFileSync(new URL("./files/bank.xlsx", import.meta.url));
  const t = await parseFile(new File([bytes], "bank.xlsx"));
  expect(t.headers).toEqual(["תאריך", "יתרה", "ריבית", "תשלום"]);
  expect(t.rawData[2]).toEqual({ תאריך: "2026-03-01", יתרה: "9100", ריבית: "0.0615", תשלום: "495.5" });
  expect(parseRate(t.rawData[2]["ריבית"])).toBe(6.15);
  await expect(parseFile(new File(["not a zip"], "bad.xlsx"))).rejects.toThrow("xlsx");
});
