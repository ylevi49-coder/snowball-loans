import type { ImportedPaymentRow, Loan } from "@/types";
import { openingBalance } from "./schedule";
import { count, periodsApart, today } from "./utils";

export type Cell = string | number | boolean | Date | null | undefined;

export type Field =
  | "name" | "originalAmount" | "currentBalance" | "annualInterestRate" | "monthlyInterestAmount"
  | "monthlyPayment" | "principalAmount" | "paymentDate" | "notes";
/** Field -> index of the column in the table. */
export type Mapping = Partial<Record<Field, number>>;

/** One table found in the file. A sheet can hold several, one under the other or side by side. */
export interface SourceTable {
  where: string;
  title: string;
  headers: string[];
  rows: string[][];
  totals: string[][];
  /** Loan amount written above the table. */
  original?: number;
}
export interface Unread { where: string; text: string }
export interface ParsedFile { tables: SourceTable[]; unread: Unread[] }

/** notes say what is written in the file in place of a number that is missing. A missing number is never 0. */
export interface FoundLoan { loan: Partial<Loan>; source: string; warnings: string[]; notes?: Partial<Record<"currentBalance" | "annualInterestRate" | "monthlyPayment", string>> }
export interface ImportResult { loans: FoundLoan[]; unread: Unread[] }

/* ───────────── Reading cells ───────────── */

const pad = (n: number) => String(n).padStart(2, "0");

function cellText(c: Cell): string {
  if (c === null || c === undefined) return "";
  // Excel dates arrive as UTC midnight.
  if (c instanceof Date) return `${c.getUTCFullYear()}-${pad(c.getUTCMonth() + 1)}-${pad(c.getUTCDate())}`;
  if (typeof c === "number") return String(Math.round(c * 1e8) / 1e8);
  const text = String(c).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/[\u2212\u2013](?=\s*[\d₪])/g, "-").replace(/\s+/g, " ").trim();
  return /^[-\u2013\u2014\u2212]+$/.test(text) ? "" : text; // a dash is an empty cell
}

/** A whole cell that is a number: 1,234.50  ₪900  (12.5)  12.5-  4.5%. Text with a number inside is not one. */
export function parseNum(raw: string | undefined): number | null {
  const t = (raw ?? "").replace(/[,\s₪$€£]|ש(?:["״׳']|'')?ח|NIS|ILS/g, "").replace(/%$/, "");
  const m = t.match(/^(\()?([-+]?)(\d+(?:\.\d*)?|\.\d+)(-)?(\))?$/);
  if (!m) return null;
  const n = parseFloat(m[3]);
  return m[1] || m[2] === "-" || m[4] ? -n : n;
}

const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const MONTH_NAME = new RegExp(`^(?:(\\d{1,2})[\\s.]*)?[בל]?(${MONTHS.join("|")}|מרס|${MONTHS.map((m) => m.slice(0, 3)).join("|")})['׳]?[\\s,./-]*(\\d{4}|\\d{2})$`);

/** Reads 2026-05-31, 31/05/2026, 31.5.26, 05/2026, 05/26, מאי 2026 and similar (day first). Returns YYYY-MM-DD or null. */
export function parseDate(raw: string | undefined): string | null {
  const t = (raw ?? "").trim().replace(/[ T]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?Z?$/, "");
  const iso = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  const local = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/);
  const month = t.match(/^(\d{1,2})[./-](\d{4}|\d{2})$/);
  const word = t.match(MONTH_NAME);
  const [y, m, d] = (
    iso ? [iso[1], iso[2], iso[3]]
    : local ? [local[3], local[2], local[1]]
    : month && !/^\d+\.\d+$/.test(month[2].length === 2 ? t : "") ? [month[2], month[1], "1"]
    : word ? [word[3], word[2] === "מרס" ? 3 : MONTHS.findIndex((n) => n.startsWith(word[2].slice(0, 3))) + 1, word[1] ?? 1]
    : [0, 0, 0]
  ).map(Number);
  const year = y > 0 && y < 100 ? 2000 + y : y;
  if (!year || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${year}-${pad(m)}-${pad(d)}`;
}

/** Inside a date column a bare number can be Excel's own count of days since 1900. */
function dateCell(raw: string | undefined): string | null {
  const days = /^\d{5}(\.\d+)?$/.test(raw ?? "") ? Math.floor(Number(raw)) : 0;
  return days >= 25000 && days <= 80000 ? new Date(Date.UTC(1899, 11, 30 + days)).toISOString().slice(0, 10) : parseDate(raw);
}

const middle = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

/**
 * How to read a column of yearly rates. Excel keeps 4.5% as 0.045, but a column with 0.2 and 4.5 already is in percent,
 * so the whole column decides. When the interest itself is known, it decides.
 */
function rateReader(table: Pick<SourceTable, "headers" | "rows">, m: Mapping): (raw: string | undefined) => number | undefined {
  const at = m.annualInterestRate;
  if (at === undefined) return () => undefined;
  // A cell that says 4.5% already is in percent.
  const values = table.rows.map((r) => r[at]).filter((c) => c && !c.includes("%")).map(parseNum).filter((v): v is number => v !== null && v !== 0);
  let share = values.length > 0 && values.every((v) => Math.abs(v) < 0.3);
  if (share && m.monthlyInterestAmount !== undefined && m.currentBalance !== undefined && m.paymentDate !== undefined) {
    const real = table.rows.slice(1).flatMap((r, i) => {
      const open = parseNum(table.rows[i][m.currentBalance!]);
      const interest = parseNum(r[m.monthlyInterestAmount!]);
      return open && open > 100 && interest !== null ? [(interest / open) * 1200] : [];
    });
    if (real.length > 0) share = Math.abs(middle(values) * 100 - middle(real)) < Math.abs(middle(values) - middle(real));
  }
  const compounded = /מתואמ|אפקטיבי/.test(table.headers[at] ?? "") && m.paymentDate === undefined;
  return (raw) => {
    const v = parseNum(raw);
    if (v === null) return undefined;
    const percent = share && !raw!.includes("%") ? Math.round(v * 1e6) / 1e4 : v;
    return compounded ? Math.round(((1 + percent / 100) ** (1 / 12) - 1) * 1200 * 1000) / 1000 : percent;
  };
}

/** Splits CSV text into rows. Handles quotes, line breaks inside quotes, and , ; or tab as separator. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const count = (c: string) => src.split(c).length;
  const sep = count("\t") > 1 && count("\t") >= count(",") / 2 ? "\t" : count(";") > 1 && count(";") >= count(",") / 2 ? ";" : ",";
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

/** Hebrew files from older programs are saved as windows-1255 and not UTF-8. */
function decodeText(buffer: ArrayBuffer): string {
  const [a, b] = new Uint8Array(buffer.slice(0, 2));
  if ((a === 0xff && b === 0xfe) || (a === 0xfe && b === 0xff)) return new TextDecoder(a === 0xff ? "utf-16le" : "utf-16be").decode(buffer);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1255").decode(buffer);
  }
}

/** Many banks give a web page with the ending xls. Every table in it is read. */
function sheetsFromHtml(html: string): { name: string; rows: string[][] }[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const rows: string[][] = [];
  const text = (el: Element) => (el.textContent ?? "").trim();
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (child.tagName === "TABLE" && !child.querySelector("table")) {
        rows.push([]);
        // A cell that covers several rows keeps its place in each of them.
        const covered: Record<number, number> = {};
        for (const tr of Array.from(child.querySelectorAll("tr"))) {
          const row: string[] = [];
          const skip = () => { while (covered[row.length] > 0) { covered[row.length]--; row.push(""); } };
          for (const td of Array.from(tr.children)) {
            skip();
            const wide = Math.min(50, Number(td.getAttribute("colspan")) || 1);
            const high = Math.min(1200, Number(td.getAttribute("rowspan")) || 1);
            for (let k = 0; k < wide; k++) {
              if (high > 1) covered[row.length] = high - 1;
              row.push(k === 0 ? text(td) : "");
            }
          }
          skip();
          rows.push(row);
        }
        rows.push([]);
      } else if (child.children.length > 0) walk(child);
      else if (!["SCRIPT", "STYLE"].includes(child.tagName) && text(child)) rows.push([text(child)]);
    }
  };
  walk(doc.body);
  return [{ name: "", rows }];
}

export async function parseFile(file: File): Promise<ParsedFile> {
  const buffer = await file.arrayBuffer();
  const head = new Uint8Array(buffer.slice(0, 4));
  let sheets: { name: string; rows: Cell[][] }[];
  if (head[0] === 0x50 && head[1] === 0x4b) {
    const { default: readExcelFile } = await import("read-excel-file/browser");
    try {
      sheets = (await readExcelFile(file, { worker: false } as never)).map((s) => ({ name: s.sheet, rows: s.data as Cell[][] }));
    } catch {
      throw new Error("לא הצלחתי לקרוא את הקובץ. פתח אותו ב-Excel ושמור בשם כקובץ xlsx, ואז נסה שוב");
    }
  } else if (head[0] === 0xd0 && head[1] === 0xcf) {
    throw new Error("זה קובץ Excel ישן או נעול בסיסמה. פתח אותו ב-Excel, בחר שמירה בשם וקובץ xlsx, ואז העלה את החדש");
  } else {
    const text = decodeText(buffer);
    sheets = /^\s*(<|\uFEFF<)/.test(text) ? sheetsFromHtml(text) : [{ name: "", rows: parseCsv(text) }];
  }
  return findTables(sheets);
}

/* ───────────── Finding the tables ───────────── */

const has = (re: RegExp) => (h: string) => re.test(h);
/** Dates of payments. "תאריך סיום" and "תשלום הבא" describe the whole loan. */
const DATE = (h: string) => /תאריך|מועד|date|^חודש$|^חודש (תשלום|פרעון|פירעון)/i.test(h) && !/סיום|סוף|סופי|פתיחה|הבא|עדכון|נכונות|ביצוע|העמדה|קבלת/.test(h);
/** What is still owed is sometimes called principal: "קרן בלתי מסולקת". */
const OWED = /קרן (ה)?(בלתי|לא|שטרם) (מסולקת|נפרע|נפרעה)|קרן (לסילוק|לפירעון|לפרעון)/;
const BALANCE = (h: string) => (/יתרה|יתרת|balance/i.test(h) && !/תשלומים|תקופה|חודשים|זמן/.test(h)) || OWED.test(h);
const PRINCIPAL = (h: string) => /קרן|principal/i.test(h) && !OWED.test(h);
/** Columns beside the loan itself: linkage differences, arrears, fees, insurance. */
const BESIDE = (h: string) => /הצמד|פיגור|עמל|ביטוח|הפרש|^(ה)?מדד/.test(h) && !/כולל|לאחר|אחרי/.test(h);
const INTEREST = has(/רי?בית|interest/i);
const RATE_WORD = has(/שיעור|אחוז|שנתי|%|נומינלי|מתואמ|אפקטיבי|rate/i);
const PAYMENT = has(/תשלום|החזר|לחיוב|סכום חיוב|payment/i);
const NUMBER_OF = has(/(^|\s)(מס(['׳.]|\s|$)|מספר(\s|$))|^#/);
const BARE_SUM = has(/^סה("|״|'')?כ$/);
const ORIGINAL = has(/מקורי|ראשוני|סכום (ה)?הלוואה|original/i);
const NAME = has(/^שם(?! ה?(לווה|לקוח|בנק|סניף))|מסלול|סוג הלוואה|^(ה)?הלוואה$|מס(פר|'|׳)? (ה)?(הלוואה|תיק|מסלול)|^name$/i);
const NOTES = has(/הערות|פירוט|note/i);
const TOTAL = /^(סיכום|ס"ה|ס״ה|ס''ה|סה"כ|סה''כ|סה״כ|סהכ|סך הכל|סך הכול|סך|total)(\s|:|$)/i;
const PAGE_LINE = /^(עמוד|דף|page)\s*\d+|^\d+\s*(מתוך|\/|of)\s*\d+$/i;

/** Labels of details above a table, like "סכום מקורי:", which are no name for a loan. */
const DETAIL = /:$|^(סכום|ריבית|תאריך|יתרה|קרן|תקופה|מרווח|עוגן|בסיס|שם (ה)?(לווה|לקוח)|לכבוד|בנק|סניף)/;

const KINDS = [DATE, BALANCE, PRINCIPAL, INTEREST, PAYMENT, ORIGINAL, NAME];
const isKnown = (h: string) => KINDS.some((f) => f(h));
/** How many different kinds of loan columns the names hold. "מסלול א | מסלול ב" is one kind, so a title. */
const kinds = (names: string[]) => new Set(names.map((h) => KINDS.findIndex((f) => f(h))).filter((k) => k >= 0)).size;
const isValue = (c: string) => parseNum(c) !== null || parseDate(c) !== null;
const filled = (row: string[]) => row.filter((c) => c !== "");

/** A header row has only words, and either the words of a loan table or numbers right under it. */
function isHeader(row: string[], next: string[] | undefined): boolean {
  const cells = filled(row);
  if (cells.length < 2 || cells.some(isValue) || TOTAL.test(cells[0])) return false;
  const known = kinds(cells);
  return known >= 2 || (next !== undefined && next.length >= 2 && cells.length >= filled(next).length - 1 && filled(next).some(isValue) && known >= 1);
}

/** One date column shared by several tracks, with the track's name above its columns. */
function tracksAbove(top: string[] | undefined, names: string[]): { title: string; columns: number[] }[] {
  if (!top) return [];
  const starts = top.map((c, i) => (c ? i : -1)).filter((i) => i > 0 && !DATE(names[i] ?? "") );
  const first = names.findIndex(DATE);
  if (first < 0 || starts.length < 2 || first >= starts[0]) return [];
  const groups = starts.map((from, n) => {
    const to = starts[n + 1] ?? names.length;
    const columns = Array.from({ length: to - from }, (_, k) => from + k).filter((c) => names[c]);
    return { title: top[from], columns };
  }).filter((g) => !TOTAL.test(g.title));
  const good = groups.length >= 2 && groups.every((g) => kinds(g.columns.map((c) => names[c])) >= 2 && !g.columns.some((c) => DATE(names[c])));
  return good ? groups.map((g) => ({ title: g.title, columns: [first, ...g.columns] })) : [];
}

/** Tables placed next to each other are separated by a column that is empty all the way down. */
function sideBySide(rows: string[][]): [number, number][] {
  const width = Math.max(0, ...rows.map((r) => r.length));
  const parts: [number, number][] = [];
  let start = -1;
  for (let c = 0; c <= width; c++) {
    const empty = c === width || rows.every((r) => !r[c]);
    if (!empty && start < 0) start = c;
    if (empty && start >= 0) { parts.push([start, c]); start = -1; }
  }
  return parts;
}

/** Tables next to each other that start in different rows are read one by one. */
function columnsApart(sheet: { name: string; rows: Cell[][] }): { name: string; rows: string[][] }[] {
  const rows = sheet.rows.map((r) => r.map(cellText));
  const parts = sideBySide(rows);
  const cut = parts.map(([from, to]) => rows.map((r) => r.slice(from, to)));
  const starts = cut.map((part) => part.findIndex((r, i) => r.some(DATE) && isHeader(r, part.slice(i + 1).find((x) => filled(x).length > 0))));
  return parts.length > 1 && starts.every((i) => i >= 0) && new Set(starts).size > 1 ? cut.map((part) => ({ name: sheet.name, rows: part })) : [{ name: sheet.name, rows }];
}

export function findTables(sheets: { name: string; rows: Cell[][] }[]): ParsedFile {
  const tables: SourceTable[] = [];
  const unread: Unread[] = [];
  for (const sheet of sheets.flatMap(columnsApart)) {
    const all = sheet.rows;
    const prefix = sheet.name && sheets.length > 1 ? `גיליון ${sheet.name}, ` : "";
    // Split the sheet at every header row. Text above a header is its title.
    const blocks: { at: number; header: number; body: number; end: number }[] = [];
    const nextFilled = (i: number) => all.slice(i + 1).find((r) => filled(r).length > 0);
    for (let i = 0; i < all.length; i++) {
      if (!isHeader(all[i], nextFilled(i))) continue;
      // Two header rows: "תשלום" above "קרן | ריבית".
      const second = all[i + 1] && kinds(filled(all[i + 1])) >= kinds(filled(all[i])) - 1 && !filled(all[i + 1]).some(isValue) && filled(all[i + 1]).length >= 2 && filled(all[i + 1]).some(isKnown);
      blocks.push({ at: i, header: i, body: i + (second ? 2 : 1), end: all.length });
      if (second) i++;
    }
    if (blocks.length === 0) {
      // No loan words at all: take the first row with two cells, and the person matches the columns.
      const first = all.findIndex((r) => filled(r).length >= 2 && !filled(r).some(isValue));
      if (first >= 0) blocks.push({ at: first, header: first, body: first + 1, end: all.length });
      else {
        const text = all.filter((r) => filled(r).length > 0);
        if (text.some((r) => filled(r).some(isValue))) unread.push({ where: `${prefix}שורה 1`.trim(), text: `לא מצאתי כותרות של טבלה (${text.length} שורות)` });
        continue;
      }
    }

    let previousEnd = 0;
    const open: TableSpot["open"] = [];
    blocks.forEach((b, n) => {
      const limit = blocks[n + 1]?.header ?? all.length;
      // Lines of text just above the next header belong to the next table.
      let end = limit;
      if (n + 1 < blocks.length) while (end > b.body && !filled(all[end - 1]).some((c) => isValue(c)) ) end--;
      // Rows without a date after the last dated row are details of the next table, not payments.
      const dateCol = all[b.body - 1].findIndex((h, c) => DATE(h) && all.slice(b.body, end).filter((r) => dateCell(r[c]) !== null).length >= 2);
      const cut = end;
      if (dateCol >= 0) while (end > b.body && !dateCell(all[end - 1][dateCol]) && !TOTAL.test(filled(all[end - 1])[0] ?? "")) end--;
      {
        // Between two tables, details of the next one like its original amount are expected.
        const tail = all.slice(end, cut).filter((r) => r.some(isValue) && (n + 1 === blocks.length || !filled(r).some((c) => ORIGINAL(c) || DETAIL.test(c) || NAME(c))));
        if (tail.length > 0) unread.push({ where: `${prefix}שורות ${end + 1} עד ${cut}`, text: `אחרי הטבלה: ${tail.slice(0, 3).map((r) => filled(r).join(" ")).join(" | ").slice(0, 200)}` });
      }
      b.end = end;
      const area = all.slice(b.header, end);
      const above = all.slice(previousEnd, b.header);
      previousEnd = end;

      const range = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => from + k);
      const names = all[b.body - 1];
      const tracks = tracksAbove(b.body - b.header === 2 ? all[b.header] : all[b.header - 1], names);
      if (tracks.length > 0) {
        for (const t of tracks) addTable({ all, b, columns: t.columns, headerRows: 1, title: t.title, sheetName: "", prefix, split: true, open, tables, unread });
        return;
      }
      let parts = sideBySide(area);
      // Two tables with nothing between them: each one starts with its own date column.
      const dates = names.map((h, c) => (DATE(h) ? c : -1)).filter((c) => c >= 0);
      if (parts.length === 1 && dates.length > 1 && dates[0] === parts[0][0]) {
        const cut = dates.map((from, k): [number, number] => [from, dates[k + 1] ?? parts[0][1]]);
        const same = new Set(cut.map(([a, z]) => names.slice(a, z).filter(Boolean).join("|")));
        if (same.size === 1) parts = cut;
      }
      const split = parts.length > 1 && parts.every(([from, to]) => names.slice(from, to).some(DATE) && kinds(names.slice(from, to)) >= 2);
      for (const [from, to] of split ? parts : [[0, Math.max(...area.map((r) => r.length))] as [number, number]]) {
        const mine = above.map((r) => (split ? r.slice(Math.max(0, from - 1), to) : r));
        const titleCells = mine.filter((r) => !r.some(isValue) || r.some(NAME)).flat().filter((c) => c && !PAGE_LINE.test(c) && !isValue(c) && !DETAIL.test(c) && !NUMBER_OF(c));
        const amount = mine.find((r) => r.some(ORIGINAL) && r.some((c) => parseNum(c) !== null));
        addTable({
          all, b, columns: range(from, to), headerRows: b.body - b.header, title: titleCells.slice(-2).join(" ").slice(0, 120),
          original: amount?.slice(amount.findIndex(ORIGINAL)).map(parseNum).find((v): v is number => v !== null),
          sheetName: sheets.length > 1 ? sheet.name : "", prefix, split, open, tables, unread,
        });
      }
    });
    const before = all.slice(0, blocks[0].header).filter((r) => filled(r).filter(isValue).length >= 2 && !r.some(ORIGINAL));
    if (before.length > 0) unread.push({ where: `${prefix}מעל הטבלה הראשונה`, text: `${before.length} שורות עם מספרים בלי כותרת` });
  }
  if (tables.length === 0) throw new Error("לא מצאתי טבלה עם כותרות ונתונים בקובץ");
  return { tables, unread };
}

interface TableSpot {
  all: string[][]; b: { header: number; body: number; end: number }; columns: number[]; headerRows: number;
  title: string; sheetName: string; original?: number; prefix: string; split: boolean;
  open: { table: SourceTable; titled: string; spot: number }[]; tables: SourceTable[]; unread: Unread[];
}

function addTable({ all, b, columns: at, headerRows, title, sheetName, original, prefix, split, open, tables, unread }: TableSpot) {
  // Names of the columns. With two header rows the upper word is carried over the empty cells beside it.
  let carry = "";
  const seen = new Map<string, number>();
  const columns: { index: number; name: string }[] = [];
  for (const c of at) {
    const low = all[b.body - 1][c] ?? "";
    let name = low;
    if (headerRows === 2) {
      if (all[b.header][c]) carry = all[b.header][c];
      name = low ? `${carry && carry !== low ? `${carry} ` : ""}${low}` : (all[b.header][c] ?? "");
    }
    if (!name) {
      if (!all.slice(b.body, b.end).some((r) => r[c])) continue;
      name = `עמודה ${c + 1}`;
    }
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    columns.push({ index: c, name: n > 1 ? `${name} (${n})` : name });
  }
  if (columns.length === 0) return;
  const spot = split ? columns[columns.length - 1].index : 0;

  const where = `${prefix}שורות ${b.header + 1} עד ${b.end}${split && title ? `, ${title}` : ""}`;
  const table: SourceTable = { where, title: cleanName(title) ? title : sheetName || title, original, headers: columns.map((c) => c.name), rows: [], totals: [] };
  const lines: string[] = [];
  for (let i = b.body; i < b.end; i++) {
    const row = columns.map((c) => all[i][c.index] ?? "");
    const cells = filled(row);
    // Empty lines, and a line under the header with only signs like ₪ and %.
    if (cells.every((c) => /^[₪%$€()\s"'׳״שחנ]{1,5}$/.test(c))) continue;
    if (TOTAL.test(cells[0])) table.totals.push(row);
    else if (cells.length === 1 && columns.length > 2) { if (!PAGE_LINE.test(cells[0])) lines.push(cells[0]); }
    else table.rows.push(row);
  }
  // Some banks write every amount of a debt with a minus.
  columns.forEach(({ name }, c) => {
    if (![BALANCE, PRINCIPAL, PAYMENT, ORIGINAL, INTEREST].some((f) => f(name))) return;
    const numbers = table.rows.map((r) => parseNum(r[c])).filter((v): v is number => v !== null && v !== 0);
    if (numbers.length === 0 || numbers.some((v) => v > 0)) return;
    for (const r of [...table.rows, ...table.totals]) { const v = parseNum(r[c]); if (v) r[c] = String(-v) + (r[c].includes("%") ? "%" : ""); }
  });
  if (lines.length > 0) unread.push({ where, text: `טקסט בתוך הטבלה: ${lines.slice(0, 3).join(" | ").slice(0, 200)}${lines.length > 3 ? ` ועוד ${lines.length - 3}` : ""}` });

  // The same header again is the next page of the same table, unless a new title or earlier dates say otherwise.
  const same = [...open].reverse().find((o) => o.table.headers.join("|") === table.headers.join("|") && o.spot === spot);
  if (same && (!title || title === same.titled)) {
    const d = guessMapping(table).paymentDate;
    const lastDate = d === undefined ? null : dateCell(same.table.rows[same.table.rows.length - 1]?.[d]);
    const firstDate = d === undefined ? null : dateCell(table.rows[0]?.[d]);
    if (!lastDate || !firstDate || firstDate > lastDate) {
      same.table.rows.push(...table.rows);
      same.table.totals.push(...table.totals);
      same.table.where = same.table.where.replace(/עד \d+/, `עד ${b.end}`);
      return;
    }
  }
  if (table.rows.length === 0) {
    unread.push({ where, text: "כותרות בלי נתונים מתחתיהן" });
    return;
  }
  tables.push(table);
  open.push({ table, titled: title, spot });
}

/* ───────────── Matching columns to fields ───────────── */

const PRIME = /פריים|prime/i;
/** The kind of interest that a track's own name tells. */
const kindOf = (name = "") => (PRIME.test(name) ? ("prime" as const) : /צמוד/.test(name) && !/(לא|אינ[הו]|בלתי) צמוד/.test(name) ? ("cpi" as const) : undefined);
const BEFORE = /לפני|פתיחה|תחיל/;

/** Matches columns by their Hebrew names and by what is in them. Works without AI. */
export function guessMapping(table: Pick<SourceTable, "headers" | "rows">): Mapping {
  const { headers, rows } = table;
  const col = (i: number) => rows.map((r) => r[i]).filter((c) => c !== "");
  const share = (i: number, ok: (c: string) => boolean) => (col(i).length === 0 ? 0 : col(i).filter(ok).length / col(i).length);
  const numeric = (i: number) => share(i, (c) => parseNum(c) !== null) > 0.6;
  /** 1, 2, 3 and on: the number of the payment. */
  const counts = (i: number) => rows.length > 2 && rows.every((r, k) => k === 0 || (parseNum(r[i]) ?? NaN) - (parseNum(rows[k - 1][i]) ?? NaN) === 1);
  const rateLike = (i: number) => share(i, (c) => parseNum(c) !== null || PRIME.test(c)) > 0.6 && col(i).every((c) => { const n = parseNum(c); return n === null || c.includes("%") || Math.abs(n) <= 30; });
  const m: Mapping = {};
  const taken = new Set<number>();
  const take = (field: Field, ok: (h: string, i: number) => boolean, last = false) => {
    if (m[field] !== undefined) return;
    const found = headers.map((h, i) => ({ h, i })).filter(({ h, i }) => !taken.has(i) && ok(h, i));
    const hit = last ? found[found.length - 1] : found[0];
    if (hit) { m[field] = hit.i; taken.add(hit.i); }
  };
  /** An amount with the linkage to the index comes before the same amount without it. */
  const takeMoney = (field: Field, ok: (h: string, i: number) => boolean) => {
    take(field, (h, i) => ok(h, i) && !BESIDE(h) && /צמוד|כולל הצמדה/.test(h) && !/לא צמוד/.test(h));
    take(field, (h, i) => ok(h, i) && !BESIDE(h));
  };
  take("paymentDate", (h, i) => DATE(h) && share(i, (c) => dateCell(c) !== null) > 0.6);
  take("originalAmount", (h, i) => ORIGINAL(h) && numeric(i));
  // Several balances: before and after the payment. The one after it is wanted.
  takeMoney("currentBalance", (h, i) => BALANCE(h) && numeric(i) && /אחרי|לאחר|סגירה|סוף/.test(h));
  takeMoney("currentBalance", (h, i) => BALANCE(h) && numeric(i) && !BEFORE.test(h));
  takeMoney("currentBalance", (h, i) => BALANCE(h) && numeric(i));
  const yearly = (h: string, i: number) => INTEREST(h) && RATE_WORD(h) && rateLike(i) && !BESIDE(h) && !/מרווח|עוגן|בסיס/.test(h);
  take("annualInterestRate", (h, i) => yearly(h, i) && !/מתואמ|אפקטיבי/.test(h));
  take("annualInterestRate", yearly);
  takeMoney("monthlyInterestAmount", (h, i) => INTEREST(h) && !PRINCIPAL(h) && numeric(i) && !rateLike(i) && !RATE_WORD(h));
  takeMoney("principalAmount", (h, i) => PRINCIPAL(h) && !INTEREST(h) && !BALANCE(h) && numeric(i));
  takeMoney("monthlyPayment", (h, i) => PAYMENT(h) && !NUMBER_OF(h) && numeric(i) && !counts(i) && /סה|כולל|חודשי|total/i.test(h));
  if (m.principalAmount !== undefined) takeMoney("monthlyPayment", (h, i) => BARE_SUM(h) && numeric(i));
  takeMoney("monthlyPayment", (h, i) => (PAYMENT(h) || (PRINCIPAL(h) && INTEREST(h))) && !NUMBER_OF(h) && !BALANCE(h) && numeric(i) && !counts(i));
  // A bare "ריבית" with small numbers can be a rate or the small interest payments of a small loan.
  const bare = headers.findIndex((h, i) => !taken.has(i) && INTEREST(h) && !RATE_WORD(h) && !BESIDE(h) && !/מרווח|עוגן|בסיס/.test(h) && rateLike(i));
  if (bare >= 0) {
    const field: Field = m.annualInterestRate !== undefined || (!col(bare).some((c) => c.includes("%")) && looksLikeAmounts(rows, bare, m)) ? "monthlyInterestAmount" : "annualInterestRate";
    if (m[field] === undefined) { m[field] = bare; taken.add(bare); }
  }
  take("name", (h, i) => NAME(h) && !numeric(i));
  take("name", (h) => NAME(h) && NUMBER_OF(h));
  take("notes", (h) => NOTES(h));
  return m;
}

/** Do these small numbers fit as interest in shekels better than as a yearly rate? The payment and the balance tell. */
function looksLikeAmounts(rows: string[][], i: number, m: Mapping): boolean {
  if (m.paymentDate === undefined) return false;
  const num = (r: string[] | undefined, f: Field) => (m[f] === undefined ? null : parseNum(r?.[m[f]!]));
  let asAmount = 0;
  let asRate = 0;
  let seen = 0;
  rows.forEach((r, k) => {
    const value = parseNum(r[i]);
    const payment = num(r, "monthlyPayment");
    const open = num(rows[k - 1], "currentBalance");
    const now = num(r, "currentBalance");
    const principal = num(r, "principalAmount") ?? (open !== null && now !== null ? open - now : null);
    if (value === null || payment === null || principal === null || (open === null && m.currentBalance !== undefined)) return;
    seen++;
    asAmount += Math.abs(payment - principal - value);
    asRate += open === null ? 0 : Math.abs(payment - principal - (open * value) / 1200);
  });
  // Without a payment to compare with, a number that changes from month to month is an amount.
  if (seen === 0) return m.principalAmount !== undefined && (rows.every((r) => !parseNum(r[i])) || new Set(rows.map((r) => r[i])).size > rows.length / 3);
  return m.currentBalance === undefined ? asAmount / seen < 1 : asAmount <= asRate;
}

/** A list of loans can have a date column too. In a payment table at least one loan has several dates. */
const isSchedule = (t: SourceTable, m: Mapping) =>
  m.paymentDate !== undefined && byTrack(t, m).some((g) => g.rows.length >= 2) && (m.monthlyInterestAmount !== undefined || m.principalAmount !== undefined || paysDown(t, m));

/** With only payments and balances, each balance has to be the one before it less a part of the payment. Otherwise these are different loans. */
function paysDown(t: SourceTable, m: Mapping): boolean {
  if (m.monthlyPayment === undefined || m.currentBalance === undefined) return false;
  return byTrack(t, m).every((g) => {
    const pairs = g.rows.slice(1).map((r, i) => [parseNum(g.rows[i][m.currentBalance!]), parseNum(r[m.currentBalance!]), parseNum(r[m.monthlyPayment!])]);
    const known = pairs.filter((p): p is number[] => p.every((x) => x !== null)).map(([a, b, pay]) => Math.sign(a - b) * (Math.abs(a - b) <= pay * 1.02 + 1 ? 1 : 0));
    return known.length > 0 && (known.filter((x) => x === 1).length > known.length * 0.7 || known.filter((x) => x === -1).length > known.length * 0.7);
  });
}
const isRateList = (m: Mapping) =>
  m.paymentDate !== undefined && m.annualInterestRate !== undefined && [m.principalAmount, m.monthlyInterestAmount, m.monthlyPayment, m.currentBalance].every((x) => x === undefined);
const isList = (m: Mapping) => m.currentBalance !== undefined || (m.originalAmount !== undefined && m.monthlyPayment !== undefined);
export const isUnderstood = (t: SourceTable, m: Mapping) => isSchedule(t, m) || isRateList(m) || isList(m);

/* ───────────── Building loans ───────────── */

const money = (n: number) => Math.round(n).toLocaleString("he-IL");
const FIELD_NAMES: Partial<Record<Field, string>> = {
  paymentDate: "תאריך", principalAmount: "קרן", monthlyInterestAmount: "ריבית", annualInterestRate: "אחוז ריבית", monthlyPayment: "תשלום", currentBalance: "יתרה",
};

export function buildLoans(file: ParsedFile, mappings: Mapping[]): ImportResult {
  const loans: FoundLoan[] = [];
  const unread = [...file.unread];
  const rateLists: { table: SourceTable; m: Mapping }[] = [];
  const again = new Map<FoundLoan, (rate: (date?: string) => number | undefined) => FoundLoan>();

  file.tables.forEach((table, i) => {
    const m = mappings[i];
    if (isSchedule(table, m)) {
      for (const group of byTrack(table, m)) {
        const found = scheduleLoan(table, m, group.rows, group.name);
        loans.push(found);
        again.set(found, (rate) => scheduleLoan(table, m, group.rows, group.name, rate));
      }
    } else if (unreadDates(table, m)) {
      const c = unreadDates(table, m)!;
      unread.push({ where: table.where, text: `לא הצלחתי לקרוא את התאריכים בעמודה "${c.header}", למשל "${c.example}". הטבלה (${table.rows.length} שורות) לא נכנסה` });
    } else if (isRateList(m)) rateLists.push({ table, m });
    else if (isList(m)) loans.push(...listLoans(table, m, unread));
    else unread.push({ where: table.where, text: `לא הבנתי מה יש בטבלה${table.title ? ` "${table.title}"` : ""} (${table.rows.length} שורות)` });
  });

  for (const { table, m } of rateLists) {
    const withTable = loans.filter((l) => l.loan.importedSchedule);
    const target = withTable.length === 1 ? withTable[0] : withTable.find((l) => table.title && l.loan.name && (table.title.includes(l.loan.name) || l.loan.name.includes(table.title)));
    if (!target) {
      unread.push({ where: table.where, text: "טבלה של שינויי ריבית, ולא ברור לאיזו הלוואה היא שייכת" });
      continue;
    }
    const steps = table.rows
      .map((r) => ({ date: dateCell(r[m.paymentDate!]), rate: rateReader(table, m)(r[m.annualInterestRate!]) }))
      .filter((s): s is { date: string; rate: number } => s.date !== null && s.rate !== undefined)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (steps.length < table.rows.length) unread.push({ where: table.where, text: `${table.rows.length - steps.length} שורות של שינויי ריבית לא נקראו` });
    const withRates = again.get(target)!((date) => steps.filter((s) => date && s.date <= date).pop()?.rate);
    Object.assign(target, withRates, { source: `${target.source} + ${table.where}` });
  }
  const names = new Map<string, number>();
  for (const { loan } of loans) {
    loan.rateType = kindOf(loan.name) ?? loan.rateType;
    const n = (names.get(loan.name ?? "") ?? 0) + 1;
    names.set(loan.name ?? "", n);
    if (n > 1) loan.name = `${loan.name} (${n})`;
  }
  return { loans, unread };
}

/** A payment table whose dates can't be read must not turn into a list with a loan for every row. */
function unreadDates(table: SourceTable, m: Mapping): { header: string; example: string } | null {
  const i = table.headers.findIndex((h, c) => DATE(h) && table.rows.filter((r) => r[c]).length > table.rows.length / 2);
  if (i < 0 || m.paymentDate !== undefined || table.rows.length < 2 || (m.principalAmount === undefined && m.monthlyInterestAmount === undefined)) return null;
  return { header: table.headers[i], example: table.rows.find((r) => r[i])![i].slice(0, 30) };
}

/** A column with the track's name splits one table into a loan for each track. */
function byTrack(table: SourceTable, m: Mapping): { name: string; rows: string[][] }[] {
  const names = m.name === undefined ? [] : [...new Set(table.rows.map((r) => r[m.name!]).filter(Boolean))];
  if (names.length < 2) return [{ name: names[0] ?? table.title, rows: table.rows }];
  let current = names[0];
  const groups = new Map<string, string[][]>(names.map((n) => [n, []]));
  for (const r of table.rows) {
    current = r[m.name!] || current;
    groups.get(current)!.push(r);
  }
  return names.map((name) => ({ name, rows: groups.get(name)! }));
}

function scheduleLoan(table: SourceTable, m: Mapping, source: string[][], name: string, rateOn?: (date?: string) => number | undefined): FoundLoan {
  const warnings: string[] = [];
  const at = (r: string[], f: Field) => (m[f] === undefined ? undefined : r[m[f]!]);
  const num = (r: string[], f: Field) => parseNum(at(r, f)) ?? undefined;

  // Every filled cell has to become a value. What doesn't is counted and reported.
  for (const f of Object.keys(FIELD_NAMES) as Field[]) {
    if (m[f] === undefined) continue;
    const bad = source.filter((r) => at(r, f) !== "" && (f === "paymentDate" ? dateCell(at(r, f)) : parseNum(at(r, f))) === null);
    const empty = source.filter((r) => at(r, f) === "").length;
    if (bad.length > 0) warnings.push(`${count(bad.length, "ערך אחד", "ערכים")} בעמודת ${FIELD_NAMES[f]} לא ${bad.length === 1 ? "נקרא" : "נקראו"}, למשל "${at(bad[0], f)!.slice(0, 30)}"`);
    if (f === "paymentDate" && empty > 0) warnings.push(`${count(empty, "שורה אחת", "שורות")} בלי תאריך`);
  }

  // "קרן (2)" means another set of columns, which one loan can't take in.
  const extra = table.headers.filter((h, i) => / \(\d+\)$/.test(h) && isKnown(h) && !Object.values(m).includes(i) && source.some((r) => parseNum(r[i]) !== null));
  if (extra.length > 0) warnings.push(`עמודות שחוזרות פעמיים לא נכנסו: ${extra.join(", ")}. ייתכן שזה מסלול נוסף`);
  const nameless = table.headers.filter((h, i) => /^עמודה \d+$/.test(h) && !Object.values(m).includes(i) && source.filter((r) => parseNum(r[i]) !== null).length > 1);
  if (nameless.length > 0) warnings.push(`יש עמודות עם מספרים ובלי כותרת, והן לא נכנסו: ${nameless.join(", ")}`);
  const readRate = rateReader(table, m);
  const raw = source.map((r) => ({
    date: dateCell(at(r, "paymentDate")) ?? undefined,
    payment: num(r, "monthlyPayment"),
    principal: num(r, "principalAmount"),
    interest: num(r, "monthlyInterestAmount"),
    balance: num(r, "currentBalance"),
    annualRate: rateOn?.(dateCell(at(r, "paymentDate")) ?? undefined) ?? readRate(at(r, "annualInterestRate")),
  }));
  return finishSchedule(raw, {
    balanceBefore: m.currentBalance !== undefined && BEFORE.test(table.headers[m.currentBalance]), name, title: table.title, source: `${table.where}`, warnings, original: m.originalAmount === undefined ? table.original : num(source[0], "originalAmount"), totals: table.totals.length === 1 && source === table.rows && !/\d{4}/.test(filled(table.totals[0])[0] ?? "") ? { principal: num(table.totals[0], "principalAmount"), interest: num(table.totals[0], "monthlyInterestAmount") } : undefined });
}

interface FinishOptions {
  name: string; title: string; source: string; warnings: string[]; original?: number;
  totals?: { principal?: number; interest?: number };
  /** The column's own name says that the balance is from before the payment. */
  balanceBefore?: boolean;
}

/** Completes the rows, checks that they add up, and turns them into a loan as it stands today. */
export function finishSchedule(raw: ImportedPaymentRow[], o: FinishOptions): FoundLoan {
  const warnings = o.warnings;
  let original = o.original;
  const rows = raw.map((r) => ({ ...r }));
  if (rows.length > 1200) warnings.push(`נכנסו רק 1,200 מתוך ${rows.length} שורות`);
  rows.splice(1200);
  for (const r of rows) {
    if (r.payment === undefined && r.principal !== undefined && r.interest !== undefined) r.payment = round2(r.principal + r.interest);
    if (r.principal === undefined && r.payment !== undefined && r.interest !== undefined) r.principal = round2(r.payment - r.interest);
    if (r.interest === undefined && r.payment !== undefined && r.principal !== undefined) r.interest = round2(r.payment - r.principal);
  }
  if (rows.every((r) => r.date) && rows.some((r, i) => i > 0 && r.date! < rows[i - 1].date!)) {
    const down = rows.every((r, i) => i === 0 || r.date! <= rows[i - 1].date!);
    if (down) rows.reverse();
    else {
      rows.sort((a, b) => a.date!.localeCompare(b.date!));
      warnings.push("התאריכים לא היו לפי הסדר, וסידרתי אותם. ייתכן שיש כאן יותר ממסלול אחד");
    }
  }
  const days = rows.map((r) => r.date).filter(Boolean);
  const twice = days.length - new Set(days).size;
  if (twice > 0) warnings.push(`${count(twice, "תאריך אחד מופיע", "תאריכים מופיעים")} יותר מפעם אחת. ייתכן שיש כאן יותר ממסלול אחד`);

  // The day the money was given: a balance and no payment. It is where the table starts.
  const gave = rows[0];
  if (rows.length > 2 && gave.balance !== undefined && !gave.payment && !gave.principal && !gave.interest) {
    original ??= gave.balance;
    rows.shift();
  }
  const short = rows.filter((r) => r.payment !== undefined && r.principal !== undefined && r.interest !== undefined && r.principal > 0 && r.payment + 1 < r.principal + r.interest);
  if (short.length > rows.length / 2) warnings.push("התשלום בטבלה קטן מהקרן והריבית ביחד. כדאי לבדוק שעמודת התשלום הותאמה נכון");

  const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const isBefore = balanceIsBefore(rows, o.balanceBefore === true);
  if (isBefore) {
    rows.forEach((r, i) => {
      const next = rows[i + 1]?.balance;
      r.balance = next ?? (r.balance !== undefined && r.principal !== undefined ? round2(Math.max(0, r.balance - r.principal)) : r.balance);
    });
  }
  fillBalances(rows, original, warnings);
  fillInterest(rows, original);

  const opening = (i: number) => (i > 0 ? rows[i - 1].balance : openingBalance(rows) ?? original);
  const months = (i: number) => (i > 0 && rows[i].date && rows[i - 1].date ? Math.max(1, periodsApart(rows[i - 1].date!, rows[i].date!)) : 1);
  const biggest = Math.max(0, ...rows.map((r) => r.balance ?? 0));
  /** The yearly rate that the interest itself shows. Rounding makes it meaningless for the last tiny balances. */
  const shown = rows.map((r, i) => {
    const start = opening(i);
    return start !== undefined && start > Math.max(50, biggest / 100) && r.interest !== undefined ? Math.round((r.interest / start / months(i)) * 1200 * 1000) / 1000 : undefined;
  });
  // The first period is often shorter or longer than a month, so its interest doesn't show the rate.
  if (shown[0] !== undefined && shown[1] !== undefined && Math.abs(shown[0] - shown[1]) > 0.15 * shown[1]) shown[0] = shown[1];
  if (rows.every((r) => r.annualRate === undefined)) rows.forEach((r, i) => { r.annualRate = shown[i]; });
  else {
    const off = rows.map((r, i) => (r.annualRate === undefined || shown[i] === undefined ? null : Math.abs(r.annualRate - shown[i]!))).filter((x): x is number => x !== null);
    if (off.length > 2 && middle(off) > Math.max(0.5, 0.2 * Math.abs(middle(shown.filter((x): x is number => x !== undefined))))) warnings.push(`אחוז הריבית בטבלה לא מתאים לריבית בשקלים. החישוב הולך לפי השקלים`);
  }

  // Checks. The person sees every one of these before anything is saved.
  const steps = rows.slice(1).map((r, i) => (r.date && rows[i].date ? periodsApart(rows[i].date!, r.date) : null));
  const usual = steps.filter((s) => s === 1).length > steps.length / 2;
  const gaps = usual ? steps.map((s, i) => ({ s, i })).filter(({ s }) => s !== null && s > 1) : [];
  if (gaps.length > 0) warnings.push(`חסרים חודשים בטבלה, למשל אחרי ${show(rows[gaps[0].i].date!)}`);
  // How much the balance grew besides the interest, as a share of it.
  const grew = rows.slice(1).flatMap((r, i) => {
    const prev = rows[i].balance;
    return prev !== undefined && prev > 100 && r.balance !== undefined && r.principal !== undefined ? [{ by: r.balance + r.principal - prev, share: (r.balance + r.principal) / prev - 1, unpaid: Math.max(0, r.principal + (r.interest ?? 0) - (r.payment ?? 0)) }] : [];
  });
  // In a grace period the interest that wasn't paid joins the balance. That is no linkage and no missing row.
  const linked = grew.filter((g) => Math.abs(g.by) > 1 && Math.abs(g.by - g.unpaid) > 1);
  const isLinked = linked.length > grew.length * 0.6 && linked.every((g) => Math.abs(g.share) < 0.02) && linked.filter((g) => g.by > 0).length > linked.length / 2;
  const jumps = linked.filter((g) => Math.abs(g.by) > 5 + 0.002 * (rows[0].balance ?? 0));
  if (!isLinked && jumps.length > 0) warnings.push(`${jumps.length === 1 ? "בשורה אחת" : `ב-${jumps.length} שורות`} היתרה לא יורדת לפי הקרן. ייתכן שחסרות שורות`);
  for (const [key, label] of [["principal", "הקרן"], ["interest", "הריבית"]] as const) {
    const want = o.totals?.[key];
    const got = total(rows.map((r) => r[key] ?? 0));
    if (want !== undefined && Math.abs(want - got) > Math.max(2, want * 0.001)) warnings.push(`סכום ${label} שנקרא הוא ${money(got)}, ובקובץ כתוב ${money(want)}`);
  }
  const lastRow = rows[rows.length - 1];
  if (lastRow.balance !== undefined && lastRow.balance > Math.max(100, 0.01 * (rows[0].balance ?? 0))) warnings.push(`הטבלה נגמרת ביתרה של ${money(lastRow.balance)} ₪. אם ההלוואה אמורה להסתיים בה, חסרות שורות`);
  if (rows.some((r) => r.balance === undefined)) warnings.push("יש שורות בלי יתרה");

  const now = today();
  let current = -1;
  rows.forEach((r, i) => { if (r.date && r.date <= now) current = i; });
  const start = openingBalance(rows) ?? original;
  const next = rows[current + 1] ?? lastRow;
  const rates = rows.slice(0, current + 2).filter((r) => r.annualRate !== undefined);
  const balance = current >= 0 ? rows[current].balance : start;
  const complete = rows.every((r) => r.date && r.balance !== undefined && r.payment !== undefined) && rows.some((r) => r.annualRate !== undefined);
  if (balance === undefined) warnings.push("לא מצאתי את היתרה של היום. צריך להקליד אותה");
  else if (!complete) warnings.push("אין בטבלה מספיק נתונים לחישוב חודש אחרי חודש, והתוכנית תחושב לפי ריבית ותשלום קבועים");
  const loan: Partial<Loan> = {
    name: cleanName(o.name) || cleanName(o.title) || GENERIC_NAME,
    originalAmount: round2(Math.max(0, original ?? start ?? rows[0].balance ?? 0)),
    currentBalance: balance === undefined ? undefined : round2(Math.max(0, balance)),
    annualInterestRate: rates[rates.length - 1]?.annualRate ?? rows.find((r) => r.annualRate !== undefined)?.annualRate,
    monthlyPayment: next.payment,
    startDate: rows[0].date,
    importedSchedule: rows,
    useSchedule: complete,
    ...rateSummary(rows),
    ...(isLinked ? { rateType: "cpi" as const } : {}),
  };
  if (current === rows.length - 1 && balance !== undefined && balance < 1) { loan.status = "paid"; loan.currentBalance = 0; }
  return { loan, source: o.source, warnings };
}

/** Is the balance written before or after the payment? The numbers themselves answer, and the column's name when they don't. */
function balanceIsBefore(rows: ImportedPaymentRow[], byName: boolean): boolean {
  const last = rows[rows.length - 1];
  if (last?.balance !== undefined && last.principal !== undefined && last.principal > 1) {
    if (Math.abs(last.balance) < 1) return false;
    if (Math.abs(last.balance - last.principal) < 2 + 0.002 * last.principal && !rows.some((r) => r !== last && r.balance !== undefined && r.balance <= last.balance!)) return true;
  }
  const pairs = rows.slice(1).map((r, i) => ({ prev: rows[i], r })).filter(({ prev, r }) => prev.balance !== undefined && r.balance !== undefined && prev.principal !== undefined && r.principal !== undefined);
  const off = (f: (p: (typeof pairs)[number]) => number) => pairs.reduce((t, p) => t + Math.abs(p.prev.balance! - p.r.balance! - f(p)), 0);
  const before = off((p) => p.prev.principal!);
  const after = off((p) => p.r.principal!);
  if (Math.abs(before - after) <= 0.01 * pairs.length + 0.2 * Math.max(before, after)) return byName;
  return before < after;
}

function fillBalances(rows: ImportedPaymentRow[], original: number | undefined, warnings: string[]) {
  const missing = rows.filter((r) => r.balance === undefined).length;
  const lastWasEmpty = rows[rows.length - 1]?.balance === undefined;
  if (missing === 0) return;
  if (missing === rows.length) {
    if (rows.some((r) => r.principal === undefined)) return;
    // From the original amount down, and without it from the last payment up.
    let b = original ?? rows.reduce((t, r) => t + r.principal!, 0);
    for (const r of rows) { b = round2(Math.max(0, b - r.principal!)); r.balance = b; }
    if (original === undefined) warnings.push("היתרה לא כתובה בטבלה. חישבתי אותה מכל תשלומי הקרן שבה, וכדאי להשוות לבנק");
    return;
  }
  rows.forEach((r, i) => { if (r.balance === undefined && rows[i - 1]?.balance !== undefined && r.principal !== undefined) r.balance = round2(Math.max(0, rows[i - 1].balance! - r.principal)); });
  for (let i = rows.length - 2; i >= 0; i--) {
    const next = rows[i + 1];
    if (rows[i].balance === undefined && next.balance !== undefined && next.principal !== undefined) rows[i].balance = round2(next.balance + next.principal);
  }
  const left = rows.filter((r) => r.balance === undefined).length;
  // A last row without a balance is simply the end of the loan.
  const onlyLast = missing === 1 && lastWasEmpty && (rows[rows.length - 1].balance ?? 1) < 1;
  if (missing > left && !onlyLast) warnings.push(`${missing - left === 1 ? "בשורה אחת" : `ב-${missing - left} שורות`} לא הייתה יתרה, וחישבתי אותה מהקרן`);
}

/** A table with only payments and balances: what didn't go off the balance is interest. With only a rate, the interest follows from it. */
function fillInterest(rows: ImportedPaymentRow[], original: number | undefined) {
  rows.forEach((r, i) => {
    const open = i > 0 ? rows[i - 1].balance : openingBalance(rows);
    if (r.interest !== undefined || r.payment !== undefined || r.principal === undefined || r.annualRate === undefined || open === undefined) return;
    r.interest = round2((open * r.annualRate) / 1200);
    r.payment = round2(r.principal + r.interest);
  });
  rows.forEach((r, i) => {
    if (r.interest !== undefined || r.principal !== undefined || r.payment === undefined || r.balance === undefined) return;
    const prev = i > 0 ? rows[i - 1].balance : undefined;
    if (prev === undefined) return;
    r.principal = round2(prev - r.balance);
    r.interest = round2(r.payment - r.principal);
  });
  const first = rows[0];
  const second = rows[1];
  if (!first || first.principal !== undefined || first.payment === undefined || first.balance === undefined || !second || second.interest === undefined || !(first.balance > 0)) return;
  const share = second.interest / first.balance;
  const open = original !== undefined && original > first.balance && original - first.balance <= first.payment ? original : (first.balance + first.payment) / (1 + share);
  first.principal = round2(open - first.balance);
  first.interest = round2(first.payment - first.principal);
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const show = (d: string) => d.split("-").reverse().join("/");
export const GENERIC_NAME = "הלוואה מיובאת";
const cleanName = (s: string) => s.replace(/^(לוח (סילוקין|תשלומים)|פירוט|טבלת תשלומים)\s*[-:–]?\s*/, "").trim().slice(0, 120);
function rateSummary(rows: ImportedPaymentRow[]): Partial<Loan> {
  const rates = rows.map((r) => r.annualRate).filter((r): r is number => r !== undefined);
  if (rates.length === 0) return {};
  // The first period is often shorter than a month, so its computed rate is left out.
  const steady = rates.length > 3 ? rates.slice(1) : rates;
  const min = Math.min(...steady);
  const max = Math.max(...steady);
  return {
    rateType: max - min > 0.1 ? "variable" : "fixed",
    rateMin: round2(min),
    rateMax: round2(max),
    rateAvg: round2(steady.reduce((a, b) => a + b, 0) / steady.length),
  };
}

function listLoans(table: SourceTable, m: Mapping, unread: Unread[]): FoundLoan[] {
  const out: FoundLoan[] = [];
  const readRate = rateReader(table, m);
  for (const r of table.rows) {
    const text = (f: Field) => (m[f] === undefined ? "" : r[m[f]!]);
    const num = (f: Field) => parseNum(text(f)) ?? undefined;
    const warnings: string[] = [];
    const notes: FoundLoan["notes"] = {};
    for (const f of ["currentBalance", "annualInterestRate", "monthlyPayment", "originalAmount"] as Field[]) {
      if (text(f) === "" || num(f) !== undefined) continue;
      if (f === "annualInterestRate") notes[f] = `בקובץ כתוב "${text(f).slice(0, 30)}"${PRIME.test(text(f)) ? ". צריך להקליד את האחוז הכולל, פריים ועוד המרווח" : ""}`;
      else if (f === "monthlyPayment") notes[f] = `בקובץ כתוב "${text(f).slice(0, 30)}"`;
      else warnings.push(`הערך "${text(f).slice(0, 30)}" לא נקרא`);
    }
    const balance = num("currentBalance") ?? num("originalAmount");
    if (balance === undefined) {
      unread.push({ where: table.where, text: `שורה בלי יתרה: ${filled(r).slice(0, 4).join(" | ").slice(0, 120)}` });
      continue;
    }
    const currency = table.headers.findIndex((h) => /^מטבע/.test(h));
    if (currency >= 0 && r[currency] && !/שקל|ש"ח|ש״ח|₪|ILS|NIS|שח/.test(r[currency])) warnings.push(`ההלוואה רשומה במטבע "${r[currency].slice(0, 20)}", וכאן הכול מחושב בשקלים`);
    const interest = num("monthlyInterestAmount");
    const rate = readRate(text("annualInterestRate")) ?? (interest !== undefined && balance > 0 ? round2((interest / balance) * 1200) : undefined);
    const principal = num("principalAmount");
    const payment = num("monthlyPayment") ?? (principal !== undefined && interest !== undefined ? round2(principal + interest) : undefined);
    out.push({
      loan: { name: text("name") || table.title, currentBalance: balance, originalAmount: num("originalAmount") ?? balance, annualInterestRate: rate, monthlyPayment: payment, notes: text("notes") },
      source: table.where,
      warnings,
      notes,
    });
  }
  return out;
}

/* ───────────── PDF and pictures, read by AI ───────────── */

export interface DocumentAnswer {
  loans: {
    name: string; originalAmount?: number; currentBalance?: number; annualInterestRate?: number; monthlyPayment?: number;
    startDate?: string; notes: string; rowsInDocument: number;
    rows: (string | number | null)[][];
  }[];
  unread: string[];
}

/** The AI copies the tables, and the same checks as for Excel run on what it copied. */
export function loansFromDocument(answer: DocumentAnswer): ImportResult {
  const loans = answer.loans.map((l): FoundLoan => {
    const warnings: string[] = [];
    if (l.rows.length !== l.rowsInDocument) warnings.push(`במסמך ${l.rowsInDocument} שורות תשלום ונקראו ${l.rows.length}`);
    if (l.rows.length >= 2) {
      const n = (v: string | number | null | undefined) => (typeof v === "number" ? (Number.isFinite(v) ? v : undefined) : parseNum(v ?? "") ?? undefined);
      const rows = l.rows.map((r) => ({
        date: parseDate(String(r[0] ?? "")) ?? undefined, payment: n(r[1]), principal: n(r[2]), interest: n(r[3]), balance: n(r[4]), annualRate: n(r[5]),
      }));
      const noDate = rows.filter((r) => !r.date).length;
      if (noDate > 0) warnings.push(`${count(noDate, "שורה אחת", "שורות")} בלי תאריך`);
      const found = finishSchedule(rows, { name: l.name, title: "", source: "המסמך", warnings, original: l.originalAmount });
      found.loan.notes = l.notes;
      return found;
    }
    return {
      loan: { name: l.name, originalAmount: l.originalAmount ?? l.currentBalance ?? 0, currentBalance: l.currentBalance || undefined, annualInterestRate: l.annualInterestRate, monthlyPayment: l.monthlyPayment || undefined, startDate: l.startDate, notes: l.notes },
      source: "המסמך",
      warnings,
    };
  });
  for (const { loan } of loans) loan.rateType = kindOf(loan.name) ?? loan.rateType;
  return { loans, unread: answer.unread.map((text) => ({ where: "המסמך", text })) };
}
