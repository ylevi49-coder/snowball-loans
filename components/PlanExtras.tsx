"use client";
import type { Loan, PayoffPlan } from "@/types";
import { inPlan, type PlanOptions } from "@/lib/snowballEngine";
import { countsIndex, scheduleOf } from "@/lib/schedule";
import { formatCurrency, formatDate, today } from "@/lib/utils";
import { Field, numberInput } from "./ui/field";

/** What the person typed. Empty means that it is not counted. */
export interface ExtrasForm { onceAmount: string; onceDate: string; prime: string; index: string }
export const NO_EXTRAS: ExtrasForm = { onceAmount: "", onceDate: "", prime: "", index: "" };

const within = (s: string, min: number, max: number) => { const n = parseFloat(s); return Number.isFinite(n) && n !== 0 ? Math.min(max, Math.max(min, n)) : undefined; };
export function optionsOf(f: ExtrasForm): PlanOptions {
  const amount = within(f.onceAmount, 0, 1e10);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(f.onceDate) ? f.onceDate : "";
  return {
    oneTime: amount && date >= today() ? { amount, month: date.slice(0, 7) } : undefined,
    primeChange: within(f.prime, -20, 20),
    indexYearly: within(f.index, -10, 30),
  };
}

const signed = (n: number) => `${n > 0 ? "עלייה" : "ירידה"} של ${Math.abs(n)}%`;
/** The assumptions in one line of words, or an empty text without any. */
export const assumedText = (o: PlanOptions) =>
  [o.primeChange && `${signed(o.primeChange)} בפריים`, o.indexYearly && `${signed(o.indexYearly)} בשנה במדד`].filter(Boolean).join(" ו");

interface Props { form: ExtrasForm; options: PlanOptions; loans: Loan[]; plan: PayoffPlan | null; extraMonthly: number; withoutPlan: boolean; onChange: (form: ExtrasForm) => void }

export function PlanExtras({ form, options, loans, plan, extraMonthly, withoutPlan, onChange }: Props) {
  const set = (key: keyof ExtrasForm) => (e: { target: { value: string } }) => onChange({ ...form, [key]: e.target.value });
  const open = loans.filter(inPlan);
  const names = (ls: Loan[]) => ls.map((l) => l.name).join(", ");
  const prime = open.filter((l) => l.rateType === "prime");
  const linked = open.filter((l) => l.rateType === "cpi");
  const counted = linked.filter((l) => { const rows = scheduleOf(l); return rows !== null && countsIndex(rows); });
  const once = options.oneTime;
  const left = plan?.oneTimeLeft ?? 0;

  const notes: string[] = [];
  if (parseFloat(form.onceAmount) > 0 && !once && form.onceDate) notes.push("התאריך של התשלום החד פעמי עבר, ולכן הוא לא נכלל. אם כבר שילמת אותו, מעדכנים את היתרה של ההלוואה.");
  else if (parseFloat(form.onceAmount) > 0 && !once) notes.push("כדי שהתשלום החד פעמי ייכנס לתוכנית, צריך לבחור מתי הוא מגיע.");
  if (once && withoutPlan) notes.push("התשלום החד פעמי לא נכנס ל\"ללא אסטרטגיה\". בוחרים כדור שלג או מפולת.");
  else if (once && left >= once.amount) notes.push("אף הלוואה לא קיבלה את התשלום החד פעמי: או שההלוואות נגמרות לפניו, או שהוא קטן מהמינימום או מהעמלה.");
  else if (once && left >= 1) notes.push(`${formatCurrency(left)} מהתשלום החד פעמי נשארים אצלך, כי ההלוואות לא צריכות אותם.`);
  if (options.primeChange) notes.push(prime.length > 0 ? `השינוי בפריים מחושב ב: ${names(prime)}. התשלום משתנה, והסוף נשאר באותו מועד.` : "אף הלוואה לא מסומנת כפריים, אז השינוי בפריים לא משפיע. מסמנים בעריכת ההלוואה.");
  if (options.indexYearly) {
    if (linked.length === 0) notes.push("אף הלוואה לא מסומנת כצמודה למדד, אז השינוי במדד לא משפיע. מסמנים בעריכת ההלוואה.");
    else if (counted.length < linked.length) notes.push(`השינוי במדד מחושב ב: ${names(linked.filter((l) => !counted.includes(l)))}. היתרה והתשלומים עולים איתו.`);
    if (counted.length > 0) notes.push(`בטבלה של הבנק כבר יש הצמדה, ולכן לא הוספנו אותה שוב: ${names(counted)}.`);
  }
  const spared = !plan || withoutPlan || plan.unpaidLoans.length > 0 ? [] : open.filter((l) => ((l.prepayFee ?? 0) > 0 || (l.prepayPercent ?? 0) > 0) && !plan.loanResults.find((r) => r.loanId === l.id)?.monthlyRows.some((r) => r.isExtra));
  if (spared.length > 0 && (extraMonthly > 0 || once || open.length > 1)) notes.push(`בעמלות שמילאת לא משתלם לפרוע מוקדם את ${names(spared)}, ולכן התוכנית לא עושה את זה.${spared.length === open.length ? " הכסף הנוסף נשאר אצלך." : ""}`);
  const active = [once && `תשלום חד פעמי של ${formatCurrency(once.amount)} ב${formatDate(`${once.month}-01`)}`, assumedText(options)].filter(Boolean);

  return (
    <div className="w-full border-t border-slate-100 pt-3 space-y-2">
      <details>
        <summary className="cursor-pointer text-sm font-medium text-slate-700">תשלום חד פעמי, ומה אם הפריים או המדד ישתנו</summary>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-3">
          <Field label="תשלום חד פעמי (₪)" help="בונוס, חיסכון שנפתח או כל סכום שמגיע פעם אחת.">{(p) => <input {...p} {...numberInput} value={form.onceAmount} onChange={set("onceAmount")} />}</Field>
          <Field label="מתי הוא מגיע">{(p) => <input {...p} type="date" min={today()} value={form.onceDate} onChange={set("onceDate")} />}</Field>
          <Field label="שינוי בריבית הפריים (%)" help="1 פירושו שהפריים עולה באחוז אחד מעכשיו. לירידה מקלידים מינוס.">{(p) => <input {...p} {...numberInput} min={-20} max={20} inputMode="text" value={form.prime} onChange={set("prime")} />}</Field>
          <Field label="עליית המדד בשנה (%)" help="למשל 2 או 3. זו הנחה שלך ולא תחזית.">{(p) => <input {...p} {...numberInput} min={-10} max={30} inputMode="text" value={form.index} onChange={set("index")} />}</Field>
        </div>
      </details>
      {active.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-blue-900 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
          <span>התוכנית כוללת {active.join(", וגם ")}.</span>
          <button type="button" onClick={() => onChange(NO_EXTRAS)} className="font-medium underline">בטל</button>
        </p>
      )}
      {notes.map((n) => <p key={n} className="text-xs text-slate-600">{n}</p>)}
    </div>
  );
}
