export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("he-IL", {
    style: "currency",
    currency: "ILS",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount);
}

/** Dates are plain YYYY-MM-DD strings, handled without time zones so no day or month is lost. */
export function formatDate(dateStr: string): string {
  const d = new Date(`${dateStr.slice(0, 10)}T00:00:00Z`);
  if (!dateStr || Number.isNaN(d.getTime())) return dateStr;
  return new Intl.DateTimeFormat("he-IL", { year: "numeric", month: "long", timeZone: "UTC" }).format(d);
}

export function today(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Adds months and stays inside the target month: 31 January + 1 is the last day of February. */
export function addMonths(dateStr: string, months: number): string {
  const [y, m, d] = dateStr.slice(0, 10).split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

export function monthsApart(a: string, b: string): number {
  return (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
}

/** How many monthly payments two dates are apart. A payment that moved over a weekend still counts as one month. */
export function periodsApart(a: string, b: string): number {
  const days = (Date.parse(b) - Date.parse(a)) / 86_400_000;
  return Math.max(days < 10 ? 0 : 1, Math.round(days / 30.44));
}

/** No plan and no table is longer than this. It also keeps a wrong date from starting an endless calculation. */
export const MAX_MONTHS = 1200;

/** A day written as YYYY-MM-DD, in years that a loan can have. */
export function isDay(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [year, month, d] = m.slice(1).map(Number);
  return year >= 1900 && year <= 2200 && month >= 1 && month <= 12 && d >= 1 && d <= 31;
}

/** Whole months that passed between two days. From the last day of a month to the last day of another is whole too. */
export function wholeMonths(from: string, to: string): number {
  if (!isDay(from) || !isDay(to)) return 0;
  const n = monthsApart(from, to);
  return Math.max(0, n > 0 && addMonths(from, n) > to ? n - 1 : n);
}

/** 2027-01-15 as 01/2027. A plan is by months, so it has no exact day. */
export const monthOf = (d: string) => `${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** "הלוואה אחת" or "3 הלוואות". */
export const count = (n: number, one: string, many: string) => (n === 1 ? one : `${n.toLocaleString("he-IL")} ${many}`);
export const months = (n: number) => count(n, "חודש אחד", "חודשים");

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** One CSV cell. A leading = + - @ would run as a formula in Excel, so text cells get a quote in front. */
export function csvCell(value: string, isNumber = false): string {
  const safe = !isNumber && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function cn(...classes: (string | undefined | false | null)[]): string {
  return classes.filter(Boolean).join(" ");
}
