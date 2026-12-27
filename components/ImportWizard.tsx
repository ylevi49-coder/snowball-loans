"use client";
import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, FileSpreadsheet, FileText, Image as ImageIcon, Loader2, Upload } from "lucide-react";
import type { Loan } from "@/types";
import {
  buildLoans, guessMapping, isUnderstood, loansFromDocument, parseFile,
  type DocumentAnswer, type Field, type FoundLoan, type ImportResult, type Mapping, type ParsedFile,
} from "@/lib/importEngine";
import { rateChanges } from "@/lib/schedule";
import { formatCurrency, formatDate, today } from "@/lib/utils";
import { sendJson } from "@/lib/clientApi";
import { Modal } from "./ui/modal";
import { Button } from "./ui/button";
import { Select } from "./ui/select";
import { ScheduleTable } from "./ScheduleTable";

const SHEET_EXTS = [".xlsx", ".xls", ".csv"];
const AI_TYPES: Record<string, string> = { ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };
const ACCEPT = [...SHEET_EXTS, ...Object.keys(AI_TYPES)].join(",");
const MAX_AI_FILE = 10 * 1024 * 1024;

const FIELD_OPTIONS: { value: Field | ""; label: string }[] = [
  { value: "", label: "לא להכניס" },
  { value: "name", label: "שם ההלוואה או המסלול" },
  { value: "paymentDate", label: "תאריך" },
  { value: "principalAmount", label: "קרן (₪)" },
  { value: "monthlyInterestAmount", label: "ריבית בשקלים (₪)" },
  { value: "annualInterestRate", label: "ריבית שנתית (%)" },
  { value: "monthlyPayment", label: "תשלום חודשי כולל (₪)" },
  { value: "currentBalance", label: "יתרה (₪)" },
  { value: "originalAmount", label: "סכום מקורי (₪)" },
  { value: "notes", label: "הערות" },
];

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("לא הצלחתי לקרוא את הקובץ"));
    reader.readAsDataURL(file);
  });
}

type Item = FoundLoan & { selected: boolean; open: boolean };

interface Props { open: boolean; onClose: () => void; onImport: (loans: Loan[]) => void }

export function ImportWizard({ open, onClose, onImport }: Props) {
  const [file, setFile] = useState<ParsedFile | null>(null);
  const [mappings, setMappings] = useState<Mapping[]>([]);
  const [items, setItems] = useState<Item[] | null>(null);
  const [unread, setUnread] = useState<ImportResult["unread"]>([]);
  const [accepted, setAccepted] = useState(false);
  const [loading, setLoading] = useState("");
  const [error, setError] = useState("");
  const [dragging, setDragging] = useState(false);

  const reset = () => { setFile(null); setMappings([]); setItems(null); setUnread([]); setAccepted(false); setLoading(""); setError(""); };
  const close = () => { reset(); onClose(); };

  const preview = (result: ImportResult) => {
    if (result.loans.length === 0) {
      setError(["לא נמצאה אף הלוואה.", ...result.unread.map((u) => `${u.where}: ${u.text}`)].join(" "));
      return;
    }
    setError("");
    setAccepted(false);
    setUnread(result.unread);
    setItems(result.loans.map((l) => ({ ...l, selected: true, open: false })));
  };

  const readSheet = async (f: File) => {
    setLoading("קורא את כל הטבלאות בקובץ");
    const parsed = await parseFile(f);
    const guesses = parsed.tables.map(guessMapping);
    // The AI helps only with tables whose column names we don't know. Without it the person matches them.
    for (const [i, table] of parsed.tables.entries()) {
      if (isUnderstood(table, guesses[i])) continue;
      const twin = parsed.tables.findIndex((t, k) => k < i && t.headers.join("|") === table.headers.join("|"));
      if (twin >= 0) { guesses[i] = guesses[twin]; continue; }
      try {
        const answer = await sendJson("/api/ai-mapping", "POST", { headers: table.headers.slice(0, 60), sampleRows: table.rows.slice(0, 5).map((r) => r.slice(0, 60).map((c) => c.slice(0, 500))) });
        for (const [field, column] of Object.entries((answer.mapping ?? {}) as Record<string, string>)) {
          const at = table.headers.indexOf(column);
          if (at >= 0) guesses[i] = { ...guesses[i], [field]: at };
        }
      } catch { /* matched by hand on the next screen */ }
    }
    setFile(parsed);
    setMappings(guesses);
  };

  const readDocument = async (f: File, mediaType: string) => {
    if (f.size > MAX_AI_FILE) throw new Error("הקובץ גדול מדי. אפשר להעלות עד 10 מגה");
    setLoading("קורא את המסמך. לוח תשלומים ארוך יכול לקחת כמה דקות");
    const data = await fileToBase64(f);
    preview(loansFromDocument((await sendJson("/api/ai-pdf-extract", "POST", { data, mediaType })) as unknown as DocumentAnswer));
  };

  const handleFile = async (f: File | undefined) => {
    if (!f) return;
    reset();
    const ext = f.name.toLowerCase().slice(f.name.lastIndexOf("."));
    try {
      if (SHEET_EXTS.includes(ext)) await readSheet(f);
      else if (AI_TYPES[ext]) await readDocument(f, AI_TYPES[ext]);
      else throw new Error("סוג הקובץ הזה לא נתמך. אפשר xlsx, ‏xls, ‏csv, ‏PDF או תמונה");
    } catch (err) {
      setError(err instanceof Error ? err.message : "שגיאה לא ידועה");
    }
    setLoading("");
  };

  /** Tables with the same columns are matched together. */
  const groups = file ? file.tables.reduce<{ key: string; at: number[] }[]>((out, t, i) => {
    const key = t.headers.join("|");
    const g = out.find((x) => x.key === key);
    if (g) g.at.push(i); else out.push({ key, at: [i] });
    return out;
  }, []) : [];

  const setField = (at: number[], column: number, field: Field | "") =>
    setMappings((ms) => ms.map((m, i) => {
      if (!at.includes(i)) return m;
      const next = Object.fromEntries(Object.entries(m).filter(([k, v]) => v !== column && k !== field)) as Mapping;
      return field ? { ...next, [field]: column } : next;
    }));

  const update = (i: number, change: Partial<Item>) => setItems((all) => all!.map((x, k) => (k === i ? { ...x, ...change } : x)));

  const chosen = items?.filter((x) => x.selected) ?? [];
  const problems = unread.length > 0 || chosen.some((x) => x.warnings.length > 0);

  const importNow = () => {
    onImport(chosen.map(({ loan: l }, i): Loan => ({
      ...l,
      id: crypto.randomUUID(),
      name: l.name?.trim() || `הלוואה ${i + 1}`,
      originalAmount: l.originalAmount ?? l.currentBalance ?? 0,
      currentBalance: Math.max(0, l.currentBalance ?? 0),
      annualInterestRate: Math.min(100, Math.max(0, l.annualInterestRate ?? 0)),
      monthlyPayment: Math.max(0, l.monthlyPayment ?? 0),
      status: l.status ?? "active",
      priority: i,
      startDate: l.startDate || today(),
      notes: l.notes ?? "",
    })));
    close();
  };

  return (
    <Modal open={open} onClose={close} title="ייבוא הלוואות" size="2xl">
      <div className="p-6 space-y-4">
        {!file && !items && (
          <label
            className={`block border-2 border-dashed rounded-2xl p-10 text-center cursor-pointer transition-colors ${dragging ? "border-blue-400 bg-blue-50" : "border-slate-300 hover:border-blue-300 hover:bg-slate-50"}`}
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); void handleFile(e.dataTransfer.files[0]); }}
          >
            <input id="import-file-input" type="file" accept={ACCEPT} className="sr-only" disabled={loading !== ""}
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void handleFile(f); }} />
            {loading ? (
              <span className="flex flex-col items-center gap-3 text-blue-700 font-medium"><Loader2 size={36} className="animate-spin" />{loading}</span>
            ) : (
              <>
                <span className="flex justify-center gap-4 mb-4 text-slate-300"><FileSpreadsheet size={40} /><FileText size={40} /><ImageIcon size={40} /></span>
                <span className="block font-semibold text-slate-700 text-lg">גרור קובץ לכאן או לחץ לבחירה</span>
                <span className="block text-sm text-slate-500 mt-1">Excel או CSV מהבנק. כל הגיליונות והטבלאות בקובץ נקראים.</span>
                <span className="block text-sm text-slate-500">PDF ותמונה נקראים בעזרת AI, אם הוא מחובר.</span>
              </>
            )}
          </label>
        )}

        {error && (
          <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-xl flex items-start gap-2 text-red-700 text-sm">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" /><span>{error === "NO_API_KEY" ? "קריאת PDF ותמונות עדיין לא מחוברת. אפשר להעלות את הקובץ מהבנק ב-Excel או CSV, או להוסיף הלוואה ידנית." : error === "OVERLOADED" ? "שירות ה-AI עמוס כרגע. אפשר לנסות שוב בעוד כמה דקות." : error}</span>
          </div>
        )}

        {file && !items && (
          <>
            <p className="text-sm text-slate-600">נמצאו <strong>{file.tables.length}</strong> טבלאות. כדאי לוודא שכל עמודה הותאמה נכון.</p>
            {groups.map((g) => {
              const table = file.tables[g.at[0]];
              const m = mappings[g.at[0]];
              const ok = isUnderstood(table, m);
              return (
                <section key={g.key} className="rounded-xl border border-slate-200 overflow-hidden">
                  <header className="bg-slate-50 px-3 py-2 text-sm">
                    {g.at.map((i) => (
                      <p key={i} className="text-slate-700"><strong>{file.tables[i].title || "טבלה בלי שם"}</strong>: {file.tables[i].rows.length} שורות <span className="text-slate-400 text-xs">({file.tables[i].where})</span></p>
                    ))}
                    {!ok && <p className="text-amber-700 font-medium mt-1">הטבלה עוד לא מובנת. צריך לפחות יתרה, או תאריך עם קרן או ריבית.</p>}
                  </header>
                  <div className="overflow-x-auto">
                    <table className="w-full rtl-table text-sm">
                      <tbody className="divide-y divide-slate-100">
                        {table.headers.map((header, c) => {
                          const field = (Object.keys(m) as Field[]).find((k) => m[k] === c) ?? "";
                          return (
                            <tr key={c}>
                              <td className="px-3 py-2 font-medium text-slate-700">{header}</td>
                              <td className="px-3 py-2 text-slate-500 text-xs max-w-xs truncate">{table.rows.map((r) => r[c]).filter(Boolean).slice(0, 3).join(" | ") || "ריק"}</td>
                              <td className="px-3 py-2 w-56"><Select aria-label={header} options={FIELD_OPTIONS} value={field} onChange={(e) => setField(g.at, c, e.target.value as Field | "")} /></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              );
            })}
            <div className="flex justify-between pt-2">
              <Button variant="secondary" onClick={reset}>קובץ אחר</Button>
              <Button onClick={() => preview(buildLoans(file, mappings))}><Upload size={14} />המשך לבדיקה</Button>
            </div>
          </>
        )}

        {items && (
          <>
            {unread.length > 0 && (
              <div role="alert" className="p-4 bg-amber-50 border border-amber-300 rounded-xl text-sm text-amber-900">
                <p className="font-bold mb-1">יש בקובץ דברים שלא נקראו:</p>
                <ul className="list-disc list-inside space-y-1">{unread.map((u, i) => <li key={i}>{u.where}: {u.text}</li>)}</ul>
              </div>
            )}
            <p className="text-sm text-slate-600">נקראו <strong>{items.length}</strong> הלוואות. כדאי להשוות מול הקובץ לפני שמכניסים.</p>
            {items.map((x, i) => {
              const rows = x.loan.importedSchedule;
              const changes = rows ? rateChanges(rows) : [];
              return (
                <section key={i} className={`rounded-xl border p-4 ${x.selected ? "border-slate-200" : "border-slate-100 opacity-50"}`}>
                  <div className="flex items-center gap-3">
                    <input type="checkbox" checked={x.selected} aria-label={`להכניס את ${x.loan.name}`} onChange={() => update(i, { selected: !x.selected })} />
                    <input value={x.loan.name ?? ""} aria-label="שם ההלוואה" maxLength={200} onChange={(e) => update(i, { loan: { ...x.loan, name: e.target.value } })}
                      className="flex-1 min-w-0 border border-slate-200 rounded-lg px-2 py-1 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-400" />
                  </div>
                  <p className="text-sm text-slate-600 mt-2">
                    יתרה היום {formatCurrency(x.loan.currentBalance ?? 0)}, ריבית {(x.loan.annualInterestRate ?? 0).toFixed(2)}%, תשלום {formatCurrency(x.loan.monthlyPayment ?? 0)}
                  </p>
                  {rows && (
                    <p className="text-sm text-slate-600">
                      {rows.length} תשלומים{rows[0].date && rows[rows.length - 1].date ? `, מ${formatDate(rows[0].date)} עד ${formatDate(rows[rows.length - 1].date!)}` : ""}.
                      {x.loan.rateType === "variable" && ` ריבית משתנה, בין ${x.loan.rateMin!.toFixed(2)}% ל-${x.loan.rateMax!.toFixed(2)}%${changes.length <= 12 ? ` (${changes.length} שינויים)` : ""}.`}
                    </p>
                  )}
                  {x.warnings.length > 0 && (
                    <ul className="mt-2 p-3 bg-amber-50 border border-amber-200 rounded-lg text-sm text-amber-900 list-disc list-inside space-y-1">{x.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
                  )}
                  {rows && (
                    <button onClick={() => update(i, { open: !x.open })} className="mt-2 inline-flex items-center gap-1 text-sm text-blue-600 hover:underline">
                      {x.open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}{x.open ? "הסתר את הטבלה" : "הצג את כל הטבלה"}
                    </button>
                  )}
                  {rows && x.open && <div className="mt-2"><ScheduleTable rows={rows} /></div>}
                </section>
              );
            })}
            {problems && (
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} className="mt-0.5" />
                ראיתי מה לא נקרא, ואני רוצה להכניס בכל זאת
              </label>
            )}
            <div className="flex flex-wrap justify-between gap-2 pt-2">
              <Button variant="secondary" onClick={() => (file ? setItems(null) : reset())}>חזור</Button>
              <Button variant="success" disabled={chosen.length === 0 || (problems && !accepted)} onClick={importNow}>
                <CheckCircle2 size={14} />ייבא {chosen.length} הלוואות
              </Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
