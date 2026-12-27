import type { Loan, ImportedPaymentRow, VariableRateAnalysis } from "@/types";
import { today } from "./utils";

export interface ParsedFile {
  headers: string[];
  rows: string[][];
  rawData: Record<string, string>[];
}

type Cell = string | number | boolean | Date | null | undefined;

const pad = (n: number) => String(n).padStart(2, "0");

function cellText(c: Cell): string {
  if (c === null || c === undefined) return "";
  // Excel dates arrive as UTC midnight.
  if (c instanceof Date) return `${c.getUTCFullYear()}-${pad(c.getUTCMonth() + 1)}-${pad(c.getUTCDate())}`;
  if (typeof c === "number") return String(Math.round(c * 1e8) / 1e8);
  return String(c).trim();
}

/** Splits CSV text into rows. Handles quotes, line breaks inside quotes, and , ; or tab as separator. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const firstLine = src.slice(0, src.search(/\r|\n|$/));
  const sep = ["\t", ";", ","].reduce((best, c) => (firstLine.split(c).length > firstLine.split(best).length ? c : best), ",");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell.trim() === "") { quoted = true; cell = ""; }
    else if (c === sep) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

/** Hebrew CSV files from older Excel versions are saved as windows-1255 and not UTF-8. */
function decodeText(buffer: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1255").decode(buffer);
  }
}

export async function parseFile(file: File): Promise<ParsedFile> {
  if (file.name.toLowerCase().endsWith(".csv")) {
    return tableFromRows(parseCsv(decodeText(await file.arrayBuffer())));
  }
  const { readSheet } = await import("read-excel-file/browser");
  let sheet: Cell[][];
  try {
    sheet = (await readSheet(file, { worker: false } as never)) as Cell[][];
  } catch {
    throw new Error("לא הצלחתי לקרוא את הקובץ. פתח אותו ב-Excel ושמור בשם כקובץ xlsx, ואז נסה שוב");
  }
  return tableFromRows(sheet);
}

/** Finds the header row (the first with two filled cells) and keeps every value under its own column. */
export function tableFromRows(sheet: Cell[][]): ParsedFile {
  const json = sheet.map((row) => row.map(cellText));
  const headerRowIdx = json.findIndex((row) => row.filter((c) => c !== "").length >= 2);
  if (headerRowIdx === -1 || json.length <= headerRowIdx + 1) {
    throw new Error("הקובץ ריק או חסרות שורות נתונים");
  }

  const seen = new Map<string, number>();
  const columns = json[headerRowIdx]
    .map((name, index) => ({ name, index }))
    .filter((c) => c.name !== "")
    .map((c) => {
      const n = (seen.get(c.name) ?? 0) + 1;
      seen.set(c.name, n);
      return { index: c.index, name: n > 1 ? `${c.name} (${n})` : c.name };
    });

  const rows = json
    .slice(headerRowIdx + 1)
    .map((row) => columns.map((c) => row[c.index] ?? ""))
    .filter((row) => row.some((c) => c !== ""));
  if (rows.length === 0) throw new Error("לא נמצאו שורות נתונים לאחר כותרת");

  const headers = columns.map((c) => c.name);
  const rawData = rows.map((row) => Object.fromEntries(headers.map((h, i) => [h, row[i]])));
  return { headers, rows, rawData };
}

export function parseNum(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[,\s₪$€£\u200e\u200f]/g, "").replace(/%$/, "");
  const n = parseFloat(cleaned);
  return isNaN(n) ? null : n;
}

/** A yearly rate in percent. Excel keeps 4.5% as 0.045, but a cell that says "0.5%" already is in percent. */
export function parseRate(raw: string | undefined): number | null {
  const v = parseNum(raw);
  if (v === null) return null;
  return v > 0 && v < 0.3 && !raw!.includes("%") ? Math.round(v * 1e6) / 1e4 : v;
}

/** Reads 2026-05-31, 31/05/2026, 31.5.26 and similar (day first). Returns YYYY-MM-DD or null. */
export function parseDate(raw: string | undefined): string | null {
  const t = (raw ?? "").trim();
  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const local = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/);
  const [y, m, d] = iso ? [iso[1], iso[2], iso[3]].map(Number) : local ? [local[3], local[2], local[1]].map(Number) : [0, 0, 0];
  const year = y > 0 && y < 100 ? 2000 + y : y;
  if (!year || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${year}-${pad(m)}-${pad(d)}`;
}

export function analyzeVariableRate(
  rawData: Record<string, string>[],
  mapping: Record<string, string>
): VariableRateAnalysis {
  const empty: VariableRateAnalysis = {
    isVariable: false,
    isAmortizationTable: false,
    avgRate: 0,
    minRate: 0,
    maxRate: 0,
    rateSpread: 0,
    rowCount: rawData.length,
  };

  if (rawData.length < 2) return empty;

  const hasDate = !!mapping.paymentDate;
  const hasInterestAmount = !!mapping.monthlyInterestAmount;
  const hasBalance = !!mapping.currentBalance;
  const hasPrincipal = !!mapping.principalAmount;

  const isAmortizationTable =
    rawData.length >= 3 && hasDate && (hasInterestAmount || hasPrincipal);

  if (!hasInterestAmount || !hasBalance) {
    return { ...empty, isAmortizationTable };
  }

  const rates: number[] = [];
  for (const row of rawData) {
    const interest = parseNum(row[mapping.monthlyInterestAmount]);
    const balance = parseNum(row[mapping.currentBalance]);
    if (interest !== null && balance !== null && balance > 1000) {
      const annual = (interest / balance) * 12 * 100;
      if (annual > 0.5 && annual < 50) rates.push(annual);
    }
  }

  if (rates.length < 2) return { ...empty, isAmortizationTable };

  const min = Math.min(...rates);
  const max = Math.max(...rates);
  const avg = rates.reduce((a, b) => a + b, 0) / rates.length;
  const spread = max - min;

  return {
    isVariable: spread > 0.3,
    isAmortizationTable,
    avgRate: Math.round(avg * 100) / 100,
    minRate: Math.round(min * 100) / 100,
    maxRate: Math.round(max * 100) / 100,
    rateSpread: Math.round(spread * 100) / 100,
    rowCount: rawData.length,
  };
}

export function buildImportedSchedule(
  rawData: Record<string, string>[],
  mapping: Record<string, string>
): ImportedPaymentRow[] {
  return rawData
    .map((row) => {
      const interest = mapping.monthlyInterestAmount
        ? (parseNum(row[mapping.monthlyInterestAmount]) ?? undefined)
        : undefined;
      const balance = mapping.currentBalance
        ? (parseNum(row[mapping.currentBalance]) ?? undefined)
        : undefined;
      const annualRate =
        interest !== undefined && balance !== undefined && balance > 0
          ? Math.round(((interest / balance) * 12 * 100) * 100) / 100
          : undefined;
      return {
        date: mapping.paymentDate ? row[mapping.paymentDate] : undefined,
        payment: mapping.monthlyPayment
          ? (parseNum(row[mapping.monthlyPayment]) ?? undefined)
          : undefined,
        principal: mapping.principalAmount
          ? (parseNum(row[mapping.principalAmount]) ?? undefined)
          : undefined,
        interest,
        balance,
        annualRate,
      };
    })
    .filter((r) => r.interest !== undefined || r.balance !== undefined || r.payment !== undefined);
}

export function applyMapping(
  rawData: Record<string, string>[],
  mapping: Record<string, string>
): Partial<Loan>[] {
  const analysis = analyzeVariableRate(rawData, mapping);
  if (analysis.isAmortizationTable) {
    return applyAmortizationMapping(rawData, mapping, analysis);
  }
  return rawData
    .filter((row) => Object.values(row).some((v) => v.trim() !== ""))
    .map((row) => loanFromRow(row, mapping))
    .filter((l) => l.name || l.currentBalance);
}

function loanFromRow(
  row: Record<string, string>,
  mapping: Record<string, string>
): Partial<Loan> {
  const loan: Partial<Loan> = {};
  if (mapping.name) loan.name = row[mapping.name]?.trim() ?? "";
  if (mapping.originalAmount) {
    const v = parseNum(row[mapping.originalAmount]);
    if (v !== null) loan.originalAmount = v;
  }
  if (mapping.currentBalance) {
    const v = parseNum(row[mapping.currentBalance]);
    if (v !== null) loan.currentBalance = v;
  }
  if (mapping.annualInterestRate) {
    const v = parseRate(row[mapping.annualInterestRate]);
    if (v !== null) loan.annualInterestRate = v;
  }
  if (!loan.annualInterestRate && mapping.monthlyInterestAmount && mapping.currentBalance) {
    const interest = parseNum(row[mapping.monthlyInterestAmount]);
    const balance = parseNum(row[mapping.currentBalance]);
    if (interest !== null && balance !== null && balance > 0) {
      loan.annualInterestRate = Math.round(((interest / balance) * 12 * 100) * 100) / 100;
    }
  }
  if (mapping.monthlyPayment) {
    const v = parseNum(row[mapping.monthlyPayment]);
    if (v !== null) loan.monthlyPayment = v;
  } else if (mapping.principalAmount && mapping.monthlyInterestAmount) {
    const p = parseNum(row[mapping.principalAmount]);
    const i = parseNum(row[mapping.monthlyInterestAmount]);
    if (p !== null && i !== null) loan.monthlyPayment = p + i;
  }
  if (mapping.notes) loan.notes = row[mapping.notes]?.trim() ?? "";
  return loan;
}

function applyAmortizationMapping(
  rawData: Record<string, string>[],
  mapping: Record<string, string>,
  analysis: VariableRateAnalysis
): Partial<Loan>[] {
  const schedule = buildImportedSchedule(rawData, mapping);
  if (schedule.length === 0) return [];

  // A bank table starts at the first payment, which may be years ago. Today's state is the last row up to today.
  const now = today();
  let current = 0;
  rawData.forEach((row, i) => {
    const date = mapping.paymentDate ? parseDate(row[mapping.paymentDate]) : null;
    if (date && date <= now) current = i;
  });
  const firstRow = rawData[0];
  const row = rawData[current];
  const name = mapping.name ? firstRow[mapping.name]?.trim() : undefined;
  const balanceAt = (r: Record<string, string>) => (mapping.currentBalance ? parseNum(r[mapping.currentBalance]) : null);
  const numAt = (field: string) => (mapping[field] ? parseNum(row[mapping[field]]) : null);
  const currentBalance = balanceAt(row) ?? 0;
  const originalAmount = (mapping.originalAmount ? parseNum(firstRow[mapping.originalAmount]) : null) ?? balanceAt(firstRow) ?? currentBalance;
  const annualInterestRate =
    (mapping.annualInterestRate ? parseRate(row[mapping.annualInterestRate]) : null) ?? analysis.avgRate;
  const monthlyPayment = numAt("monthlyPayment") ?? (numAt("principalAmount") ?? 0) + (numAt("monthlyInterestAmount") ?? 0);

  const loan: Partial<Loan> = {
    name: name || "הלוואה מיובאת",
    originalAmount,
    currentBalance,
    annualInterestRate,
    monthlyPayment,
    rateType: analysis.isVariable ? "variable" : "fixed",
    rateMin: analysis.minRate,
    rateMax: analysis.maxRate,
    rateAvg: analysis.avgRate,
    importedSchedule: schedule,
  };

  return [loan];
}
