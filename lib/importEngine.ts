import type { ImportedPaymentRow, Loan } from "@/types";
import { today } from "./utils";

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

export interface FoundLoan { loan: Partial<Loan>; source: string; warnings: string[] }
export interface ImportResult { loans: FoundLoan[]; unread: Unread[] }

/* ───────────── Reading cells ───────────── */

const pad = (n: number) => String(n).padStart(2, "0");

function cellText(c: Cell): string {
  if (c === null || c === undefined) return "";
  // Excel dates arrive as UTC midnight.
  if (c instanceof Date) return `${c.getUTCFullYear()}-${pad(c.getUTCMonth() + 1)}-${pad(c.getUTCDate())}`;
  if (typeof c === "number") return String(Math.round(c * 1e8) / 1e8);
  return String(c).replace(/[\u200e\u200f\u202a-\u202e]/g, "").replace(/\s+/g, " ").trim();
}

/** A whole cell that is a number: 1,234.50  ₪900  (12.5)  12.5-  4.5%. Text with a number inside is not one. */
export function parseNum(raw: string | undefined): number | null {
  const t = (raw ?? "").replace(/[,\s₪$€£]|ש"ח|ש''ח/g, "").replace(/%$/, "");
  const m = t.match(/^(\()?([-+]?)(\d+(?:\.\d*)?|\.\d+)(-)?(\))?$/);
  if (!m) return null;
  const n = parseFloat(m[3]);
  return m[1] || m[2] === "-" || m[4] ? -n : n;
}

/** Reads 2026-05-31, 31/05/2026, 31.5.26, 05/2026 and similar (day first). Returns YYYY-MM-DD or null. */
export function parseDate(raw: string | undefined): string | null {
  const t = (raw ?? "").trim();
  const iso = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const local = t.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/);
  const month = t.match(/^(\d{1,2})[./-](\d{4})$/);
  const [y, m, d] = (iso ? [iso[1], iso[2], iso[3]] : local ? [local[3], local[2], local[1]] : month ? [month[2], month[1], "1"] : [0, 0, 0]).map(Number);
  const year = y > 0 && y < 100 ? 2000 + y : y;
  if (!year || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${year}-${pad(m)}-${pad(d)}`;
}

/** A yearly rate in percent. Excel keeps 4.5% as 0.045, but a cell that says "0.5%" already is in percent. */
export function parseRate(raw: string | undefined): number | null {
  const v = parseNum(raw);
  if (v === null) return null;
  return v > 0 && v < 0.3 && !raw!.includes("%") ? Math.round(v * 1e6) / 1e4 : v;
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
        for (const tr of Array.from(child.querySelectorAll("tr"))) {
          rows.push(Array.from(tr.children).flatMap((td) => {
            const span = Math.min(50, Number(td.getAttribute("colspan")) || 1);
            return [text(td), ...Array<string>(span - 1).fill("")];
          }));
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
const DATE = has(/תאריך|מועד|date|^חודש$|^חודש (תשלום|פרעון|פירעון)/i);
const BALANCE = has(/יתרה|יתרת|balance/i);
const PRINCIPAL = has(/קרן|principal/i);
const INTEREST = has(/רי?בית|interest/i);
const RATE_WORD = has(/שיעור|אחוז|שנתי|%|נומינלי|מתואמ|אפקטיבי|rate/i);
const PAYMENT = has(/תשלום|החזר|לחיוב|סכום חיוב|payment/i);
const NUMBER_OF = has(/^(מס|מספר|#)/);
const ORIGINAL = has(/מקורי|ראשוני|סכום (ה)?הלוואה|original/i);
const NAME = has(/^שם|מסלול|סוג הלוואה|^(ה)?הלוואה$|מס(פר|'|׳)? (ה)?(הלוואה|תיק|מסלול)|^name$/i);
const NOTES = has(/הערות|פירוט|note/i);
const TOTAL = /^(סה"כ|סה''כ|סה״כ|סהכ|סך הכל|סך הכול|סך|total)(\s|:|$)/i;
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

export function findTables(sheets: { name: string; rows: Cell[][] }[]): ParsedFile {
  const tables: SourceTable[] = [];
  const unread: Unread[] = [];
  for (const sheet of sheets) {
    const all = sheet.rows.map((r) => r.map(cellText));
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
      const dateCol = all[b.body - 1].findIndex((h, c) => DATE(h) && all.slice(b.body, end).filter((r) => parseDate(r[c]) !== null).length >= 2);
      const cut = end;
      if (dateCol >= 0) while (end > b.body && !parseDate(all[end - 1][dateCol]) && !TOTAL.test(filled(all[end - 1])[0] ?? "")) end--;
      if (n + 1 === blocks.length) {
        const tail = all.slice(end, cut).filter((r) => filled(r).some(isValue));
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
      const parts = sideBySide(area);
      const split = parts.length > 1 && parts.every(([from, to]) => names.slice(from, to).some(DATE) && kinds(names.slice(from, to)) >= 2);
      for (const [from, to] of split ? parts : [[0, Math.max(...area.map((r) => r.length))] as [number, number]]) {
        const mine = above.map((r) => (split ? r.slice(Math.max(0, from - 1), to) : r));
        const titleCells = mine.flat().filter((c) => c && !PAGE_LINE.test(c) && !isValue(c) && !DETAIL.test(c));
        const amount = mine.find((r) => r.some(ORIGINAL) && r.some((c) => parseNum(c) !== null));
        addTable({
          all, b, columns: range(from, to), headerRows: b.body - b.header, title: titleCells.slice(-2).join(" ").slice(0, 120),
          original: amount?.map(parseNum).find((v): v is number => v !== null),
          sheetName: sheets.length > 1 ? sheet.name : "", prefix, split, open, tables, unread,
        });
      }
    });
    const before = all.slice(0, blocks[0].header).filter((r) => filled(r).filter(isValue).length >= 2);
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
  const table: SourceTable = { where, title: title || sheetName, original, headers: columns.map((c) => c.name), rows: [], totals: [] };
  const lines: string[] = [];
  for (let i = b.body; i < b.end; i++) {
    const row = columns.map((c) => all[i][c.index] ?? "");
    const cells = filled(row);
    if (cells.length === 0) continue;
    if (TOTAL.test(cells[0])) table.totals.push(row);
    else if (cells.length === 1 && columns.length > 2) { if (!PAGE_LINE.test(cells[0])) lines.push(cells[0]); }
    else table.rows.push(row);
  }
  if (lines.length > 0) unread.push({ where, text: `טקסט בתוך הטבלה: ${lines.slice(0, 3).join(" | ").slice(0, 200)}${lines.length > 3 ? ` ועוד ${lines.length - 3}` : ""}` });

  // The same header again is the next page of the same table, unless a new title or earlier dates say otherwise.
  const same = [...open].reverse().find((o) => o.table.headers.join("|") === table.headers.join("|") && o.spot === spot);
  if (same && (!title || title === same.titled)) {
    const d = guessMapping(table).paymentDate;
    const lastDate = d === undefined ? null : parseDate(same.table.rows[same.table.rows.length - 1]?.[d]);
    const firstDate = d === undefined ? null : parseDate(table.rows[0]?.[d]);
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

/** Matches columns by their Hebrew names and by what is in them. Works without AI. */
export function guessMapping(table: Pick<SourceTable, "headers" | "rows">): Mapping {
  const { headers, rows } = table;
  const col = (i: number) => rows.map((r) => r[i]).filter((c) => c !== "");
  const share = (i: number, ok: (c: string) => boolean) => (col(i).length === 0 ? 0 : col(i).filter(ok).length / col(i).length);
  const numeric = (i: number) => share(i, (c) => parseNum(c) !== null) > 0.6;
  const rateLike = (i: number) => numeric(i) && col(i).every((c) => { const n = parseNum(c); return n === null || c.includes("%") || Math.abs(n) <= 30; });
  const m: Mapping = {};
  const taken = new Set<number>();
  const take = (field: Field, ok: (h: string, i: number) => boolean, last = false) => {
    if (m[field] !== undefined) return;
    const found = headers.map((h, i) => ({ h, i })).filter(({ h, i }) => !taken.has(i) && ok(h, i));
    const hit = last ? found[found.length - 1] : found[0];
    if (hit) { m[field] = hit.i; taken.add(hit.i); }
  };
  take("paymentDate", (h, i) => DATE(h) && share(i, (c) => parseDate(c) !== null) > 0.6);
  take("originalAmount", (h, i) => ORIGINAL(h) && numeric(i));
  // Several balances: before and after the payment. The one after it is wanted.
  take("currentBalance", (h, i) => BALANCE(h) && numeric(i) && /אחרי|לאחר|סגירה|סוף/.test(h));
  take("currentBalance", (h, i) => BALANCE(h) && numeric(i) && !/לפני|פתיחה|תחיל/.test(h));
  take("currentBalance", (h, i) => BALANCE(h) && numeric(i));
  take("annualInterestRate", (h, i) => INTEREST(h) && RATE_WORD(h) && rateLike(i) && !/מתואמ|אפקטיבי|מרווח|עוגן|בסיס/.test(h));
  take("annualInterestRate", (h, i) => INTEREST(h) && RATE_WORD(h) && rateLike(i) && !/מרווח|עוגן|בסיס/.test(h));
  take("monthlyInterestAmount", (h, i) => INTEREST(h) && !PRINCIPAL(h) && numeric(i) && !rateLike(i) && !RATE_WORD(h));
  take("principalAmount", (h, i) => PRINCIPAL(h) && !INTEREST(h) && !BALANCE(h) && numeric(i));
  take("monthlyPayment", (h, i) => PAYMENT(h) && !NUMBER_OF(h) && numeric(i) && /סה|כולל|חודשי|total/i.test(h));
  take("monthlyPayment", (h, i) => (PAYMENT(h) || (PRINCIPAL(h) && INTEREST(h))) && !NUMBER_OF(h) && !BALANCE(h) && numeric(i) && !/הפרש|עמל|ביטוח/.test(h));
  // A bare "ריבית" with small numbers: a rate, unless the balance says these are the last small interest payments.
  const bare = headers.findIndex((h, i) => !taken.has(i) && INTEREST(h) && !RATE_WORD(h) && !/מרווח|עוגן|בסיס/.test(h) && rateLike(i));
  if (bare >= 0) {
    const field: Field = m.annualInterestRate !== undefined || (m.principalAmount !== undefined && m.monthlyInterestAmount === undefined && !col(bare).some((c) => c.includes("%")) && new Set(col(bare)).size > col(bare).length / 3 && fitsInterest(rows, bare, m)) ? "monthlyInterestAmount" : "annualInterestRate";
    if (m[field] === undefined) { m[field] = bare; taken.add(bare); }
  }
  take("name", (h, i) => NAME(h) && (NUMBER_OF(h) || !numeric(i)));
  take("notes", (h) => NOTES(h));
  return m;
}

/** principal + interest = payment tells that a column holds amounts and not rates. Without a payment column, amounts are assumed. */
function fitsInterest(rows: string[][], i: number, m: Mapping): boolean {
  if (m.monthlyPayment === undefined) return true;
  const ok = rows.filter((r) => Math.abs((parseNum(r[m.principalAmount!]) ?? 0) + (parseNum(r[i]) ?? 0) - (parseNum(r[m.monthlyPayment!]) ?? NaN)) < 1);
  return ok.length > rows.length / 2;
}

const isSchedule = (t: SourceTable, m: Mapping) =>
  m.paymentDate !== undefined && t.rows.length >= 2 && (m.monthlyInterestAmount !== undefined || m.principalAmount !== undefined || (m.monthlyPayment !== undefined && m.currentBalance !== undefined));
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

  file.tables.forEach((table, i) => {
    const m = mappings[i];
    if (isSchedule(table, m)) {
      for (const group of byTrack(table, m)) loans.push(scheduleLoan(table, m, group.rows, group.name));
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
      .map((r) => ({ date: parseDate(r[m.paymentDate!]), rate: parseRate(r[m.annualInterestRate!]) }))
      .filter((s): s is { date: string; rate: number } => s.date !== null && s.rate !== null)
      .sort((a, b) => a.date.localeCompare(b.date));
    if (steps.length < table.rows.length) unread.push({ where: table.where, text: `${table.rows.length - steps.length} שורות של שינויי ריבית לא נקראו` });
    for (const row of target.loan.importedSchedule!) {
      const step = steps.filter((s) => row.date && s.date <= row.date).pop();
      if (step) row.annualRate = step.rate;
    }
    target.loan = { ...target.loan, ...rateSummary(target.loan.importedSchedule!) };
    target.source += ` + ${table.where}`;
  }
  const names = new Map<string, number>();
  for (const { loan } of loans) {
    const n = (names.get(loan.name ?? "") ?? 0) + 1;
    names.set(loan.name ?? "", n);
    if (n > 1) loan.name = `${loan.name} (${n})`;
  }
  return { loans, unread };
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

function scheduleLoan(table: SourceTable, m: Mapping, source: string[][], name: string): FoundLoan {
  const warnings: string[] = [];
  const at = (r: string[], f: Field) => (m[f] === undefined ? undefined : r[m[f]!]);
  const num = (r: string[], f: Field) => parseNum(at(r, f)) ?? undefined;

  // Every filled cell has to become a value. What doesn't is counted and reported.
  for (const f of Object.keys(FIELD_NAMES) as Field[]) {
    if (m[f] === undefined) continue;
    const bad = source.filter((r) => at(r, f) !== "" && (f === "paymentDate" ? parseDate(at(r, f)) : parseNum(at(r, f))) === null);
    const empty = source.filter((r) => at(r, f) === "").length;
    if (bad.length > 0) warnings.push(`${bad.length} ערכים בעמודת ${FIELD_NAMES[f]} לא נקראו, למשל "${at(bad[0], f)!.slice(0, 30)}"`);
    if (f === "paymentDate" && empty > 0) warnings.push(`${empty} שורות בלי תאריך`);
  }

  // "קרן (2)" means another set of columns, which one loan can't take in.
  const extra = table.headers.filter((h, i) => / \(\d+\)$/.test(h) && isKnown(h) && !Object.values(m).includes(i) && source.some((r) => parseNum(r[i]) !== null));
  if (extra.length > 0) warnings.push(`עמודות שחוזרות פעמיים לא נכנסו: ${extra.join(", ")}. ייתכן שזה מסלול נוסף`);
  const raw = source.map((r) => ({
    date: parseDate(at(r, "paymentDate")) ?? undefined,
    payment: num(r, "monthlyPayment"),
    principal: num(r, "principalAmount"),
    interest: num(r, "monthlyInterestAmount"),
    balance: num(r, "currentBalance"),
    annualRate: parseRate(at(r, "annualInterestRate")) ?? undefined,
  }));
  return finishSchedule(raw, { name, title: table.title, source: `${table.where}`, warnings, original: m.originalAmount === undefined ? table.original : num(source[0], "originalAmount"), totals: table.totals.length === 1 && source === table.rows ? { principal: num(table.totals[0], "principalAmount"), interest: num(table.totals[0], "monthlyInterestAmount") } : undefined });
}

interface FinishOptions {
  name: string; title: string; source: string; warnings: string[]; original?: number;
  totals?: { principal?: number; interest?: number };
}

/** Completes the rows, checks that they add up, and turns them into a loan as it stands today. */
export function finishSchedule(raw: ImportedPaymentRow[], o: FinishOptions): FoundLoan {
  const warnings = o.warnings;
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
  if (twice > 0) warnings.push(`${twice} תאריכים מופיעים יותר מפעם אחת. ייתכן שיש כאן יותר ממסלול אחד`);

  // Is the balance written before or after the payment? The numbers themselves answer.
  const pairs = rows.slice(1).map((r, i) => ({ prev: rows[i], r })).filter(({ prev, r }) => prev.balance !== undefined && r.balance !== undefined);
  const miss = (f: (p: (typeof pairs)[number]) => number | undefined) => pairs.map((p) => Math.abs(p.prev.balance! - p.r.balance! - (f(p) ?? NaN))).filter((x) => !Number.isNaN(x));
  const after = miss((p) => p.r.principal);
  const before = miss((p) => p.prev.principal);
  const total = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const isBefore = before.length > 0 && total(before) < total(after);
  if (isBefore) {
    rows.forEach((r, i) => {
      const next = rows[i + 1]?.balance;
      r.balance = next ?? (r.balance !== undefined && r.principal !== undefined ? round2(Math.max(0, r.balance - r.principal)) : r.balance);
    });
  }
  const opening = (i: number) => {
    const r = rows[i];
    if (i > 0 && rows[i - 1].balance !== undefined) return rows[i - 1].balance;
    return r.balance !== undefined && r.principal !== undefined ? r.balance + r.principal : i === 0 ? o.original : undefined;
  };
  if (rows.every((r) => r.balance === undefined) && o.original !== undefined) {
    let b = o.original;
    for (const r of rows) { b = round2(Math.max(0, b - (r.principal ?? 0))); r.balance = b; }
  }
  if (rows.every((r) => r.annualRate === undefined)) {
    rows.forEach((r, i) => {
      const start = opening(i);
      // Rounding makes the rate of the last tiny balances meaningless.
      if (start !== undefined && start > 1000 && r.interest !== undefined) r.annualRate = Math.round((r.interest / start) * 12 * 100 * 1000) / 1000;
    });
  }

  // Checks. The person sees every one of these before anything is saved.
  const steps = rows.slice(1).map((r, i) => (r.date && rows[i].date ? monthsApart(rows[i].date!, r.date) : null));
  const usual = steps.filter((s) => s === 1).length > steps.length / 2;
  const gaps = usual ? steps.map((s, i) => ({ s, i })).filter(({ s }) => s !== null && s > 1) : [];
  if (gaps.length > 0) warnings.push(`חסרים חודשים בטבלה, למשל אחרי ${show(rows[gaps[0].i].date!)}`);
  const jumps = (isBefore ? before : after).filter((x) => x > 5 + 0.002 * (rows[0].balance ?? 0));
  if (jumps.length > 0) warnings.push(`ב-${jumps.length} שורות היתרה לא יורדת לפי הקרן. בהלוואה צמודת מדד זה רגיל, ואחרת ייתכן שחסרות שורות`);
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
  const originalAmount = o.original ?? opening(0) ?? rows[0].balance ?? 0;
  const next = rows[current + 1] ?? lastRow;
  const rates = rows.slice(0, current + 2).filter((r) => r.annualRate !== undefined);
  const complete = rows.every((r) => r.date && r.balance !== undefined && r.payment !== undefined) && rows.some((r) => r.annualRate !== undefined);
  if (!complete && rows.every((r) => r.balance !== undefined)) warnings.push("אין בטבלה מספיק נתונים לחישוב חודש אחרי חודש, והתוכנית תחושב לפי ריבית ותשלום קבועים");
  const loan: Partial<Loan> = {
    name: cleanName(o.name) || cleanName(o.title) || "הלוואה מיובאת",
    originalAmount: round2(originalAmount),
    currentBalance: current >= 0 ? (rows[current].balance ?? 0) : round2(originalAmount),
    annualInterestRate: rates[rates.length - 1]?.annualRate ?? rows.find((r) => r.annualRate !== undefined)?.annualRate ?? 0,
    monthlyPayment: next.payment ?? 0,
    startDate: rows[0].date,
    importedSchedule: rows,
    useSchedule: complete,
    ...rateSummary(rows),
  };
  if (current === rows.length - 1 && (loan.currentBalance ?? 0) < 1) { loan.status = "paid"; loan.currentBalance = 0; }
  return { loan, source: o.source, warnings };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const show = (d: string) => d.split("-").reverse().join("/");
const cleanName = (s: string) => s.replace(/^(לוח (סילוקין|תשלומים)|פירוט|טבלת תשלומים)\s*[-:–]?\s*/, "").trim().slice(0, 120);
function monthsApart(a: string, b: string): number {
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
}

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
  for (const r of table.rows) {
    const text = (f: Field) => (m[f] === undefined ? "" : r[m[f]!]);
    const num = (f: Field) => parseNum(text(f)) ?? undefined;
    const warnings: string[] = [];
    for (const f of ["currentBalance", "annualInterestRate", "monthlyPayment", "originalAmount"] as Field[]) {
      if (text(f) !== "" && num(f) === undefined) warnings.push(`הערך "${text(f).slice(0, 30)}" לא נקרא`);
    }
    const balance = num("currentBalance") ?? num("originalAmount");
    if (balance === undefined) {
      unread.push({ where: table.where, text: `שורה בלי יתרה: ${filled(r).slice(0, 4).join(" | ").slice(0, 120)}` });
      continue;
    }
    const interest = num("monthlyInterestAmount");
    const rate = parseRate(text("annualInterestRate")) ?? (interest !== undefined && balance > 0 ? round2((interest / balance) * 1200) : undefined);
    const principal = num("principalAmount");
    const payment = num("monthlyPayment") ?? (principal !== undefined && interest !== undefined ? round2(principal + interest) : undefined);
    if (rate === undefined) warnings.push("אין ריבית");
    if (payment === undefined) warnings.push("אין תשלום חודשי");
    out.push({
      loan: { name: text("name") || table.title, currentBalance: balance, originalAmount: num("originalAmount") ?? balance, annualInterestRate: rate ?? 0, monthlyPayment: payment ?? 0, notes: text("notes") },
      source: table.where,
      warnings,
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
      const n = (v: string | number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
      const rows = l.rows.map((r) => ({
        date: parseDate(String(r[0] ?? "")) ?? undefined, payment: n(r[1]), principal: n(r[2]), interest: n(r[3]), balance: n(r[4]), annualRate: n(r[5]),
      }));
      const noDate = rows.filter((r) => !r.date).length;
      if (noDate > 0) warnings.push(`${noDate} שורות בלי תאריך`);
      const found = finishSchedule(rows, { name: l.name, title: "", source: "המסמך", warnings, original: l.originalAmount });
      found.loan.notes = l.notes;
      return found;
    }
    for (const [v, label] of [[l.currentBalance, "יתרה"], [l.annualInterestRate, "ריבית"], [l.monthlyPayment, "תשלום חודשי"]] as const) {
      if (!v) warnings.push(`אין ${label} במסמך`);
    }
    return {
      loan: { name: l.name, originalAmount: l.originalAmount ?? l.currentBalance ?? 0, currentBalance: l.currentBalance ?? 0, annualInterestRate: l.annualInterestRate ?? 0, monthlyPayment: l.monthlyPayment ?? 0, startDate: l.startDate, notes: l.notes },
      source: "המסמך",
      warnings,
    };
  });
  return { loans, unread: answer.unread.map((text) => ({ where: "המסמך", text })) };
}
