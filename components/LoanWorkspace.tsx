"use client";
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Loan, PayoffPlan, PayoffStrategy } from "@/types";
import { inPlan, planStart, runPayoffSimulation, runBaselineSimulation } from "@/lib/snowballEngine";
import { SAMPLE_LOANS } from "@/lib/sampleLoans";
import { listProblem, parseLoans } from "@/lib/schemas";
import { atToday } from "@/lib/schedule";
import { movedOn } from "@/lib/editLoan";
import { ApiError } from "@/lib/clientApi";
import { formatCurrency, formatDate, months, today } from "@/lib/utils";
import { Dashboard } from "@/components/Dashboard";
import { LoanTable } from "@/components/LoanTable";
import { LoanForm } from "@/components/LoanForm";
import { LoanDetail } from "@/components/LoanDetail";
import { Charts } from "@/components/Charts";
import { ActionPlan } from "@/components/ActionPlan";
import { PlanNotes } from "@/components/PlanNotes";
import { NO_EXTRAS, PlanExtras, assumedText, optionsOf, type ExtrasForm } from "@/components/PlanExtras";
import { ScenarioComparison } from "@/components/ScenarioComparison";
import { ImportWizard } from "@/components/ImportWizard";
import { Button } from "@/components/ui/button";
import {
  LayoutDashboard, CreditCard, BarChart3, ListChecks, GitCompare, Upload, AlertTriangle,
  Download, FolderOpen, Plus, Clock, Snowflake, TrendingDown, Minus, Loader2, FlaskConical,
} from "lucide-react";

const TABS = [
  { id: "dashboard", label: "לוח בקרה", icon: LayoutDashboard },
  { id: "loans",     label: "הלוואות",  icon: CreditCard      },
  { id: "charts",    label: "גרפים",    icon: BarChart3        },
  { id: "actions",   label: "תוכנית פעולה", icon: ListChecks  },
  { id: "scenarios", label: "השוואת תרחישים", icon: GitCompare },
] as const;

type TabId = (typeof TABS)[number]["id"];
type LocalStrategy = PayoffStrategy | "baseline";

const STRATEGY_OPTIONS: { value: LocalStrategy; label: string; icon: typeof Snowflake; help: string }[] = [
  { value: "snowball",  label: "כדור שלג",      icon: Snowflake,    help: "כל הכסף הפנוי הולך להלוואה עם היתרה הקטנה ביותר, וכשהיא נגמרת התשלום שלה עובר להבאה." },
  { value: "avalanche", label: "מפולת",          icon: TrendingDown, help: "כל הכסף הפנוי הולך להלוואה היקרה ביותר. בדרך כלל זו הדרך שחוסכת הכי הרבה ריבית." },
  { value: "baseline",  label: "ללא אסטרטגיה",  icon: Minus,        help: "כל הלוואה משלמת רק את התשלום שלה, בלי תשלום נוסף." },
];

type SaveState = "idle" | "saving" | "saved" | "error";
type Plans = Record<LocalStrategy, PayoffPlan | null>;

/** Loans as they stand today. A typed balance without a date counts from now. */
const opened = (loans: Loan[]): Loan[] =>
  loans.map((l) => (l.useSchedule || l.balanceDate ? atToday(l) : { ...l, balanceDate: today() }));

interface Props {
  initialLoans: Loan[];
  subtitle: string;
  exportName: string;
  /** Saves the whole list. Throws with a message for the person when it did not save. */
  save: (loans: Loan[]) => Promise<void>;
  headerExtra?: ReactNode;
  /** Where this browser remembers the chosen strategy and the extra payment. */
  memoryKey: string;
}

/** The whole loans screen. The person's own page and the admin's view of a user both use it. */
export function LoanWorkspace({ initialLoans, subtitle, exportName, save, headerExtra, memoryKey }: Props) {
  const [loans, setLoans] = useState<Loan[]>(() => opened(initialLoans));
  const [demo, setDemo] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("dashboard");
  const [strategy, setStrategy] = useState<LocalStrategy>("snowball");
  const [extraInput, setExtraInput] = useState("0");
  const [extras, setExtras] = useState<ExtrasForm>(NO_EXTRAS);
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [editingLoan, setEditingLoan] = useState<Loan | null>(null);
  const [detailLoan, setDetailLoan] = useState<Loan | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState<{ message: string; status: number }>({ message: "", status: 0 });

  /* The choice stays on this device between visits. Without storage it simply starts over. */
  useEffect(() => {
    try {
      const kept = JSON.parse(localStorage.getItem(memoryKey) ?? "{}");
      if (STRATEGY_OPTIONS.some((o) => o.value === kept.strategy)) setStrategy(kept.strategy);
      if (Number(kept.extra) > 0) setExtraInput(String(kept.extra));
      if (kept.extras) setExtras(Object.fromEntries(Object.keys(NO_EXTRAS).map((k) => [k, typeof kept.extras[k] === "string" ? kept.extras[k] : ""])) as unknown as ExtrasForm);
    } catch { /* starts over */ }
  }, [memoryKey]);
  const remember = (next: { strategy?: LocalStrategy; extra?: string; extras?: ExtrasForm }) => {
    try { localStorage.setItem(memoryKey, JSON.stringify({ strategy, extra: extraInput, extras, ...next })); } catch { /* not kept */ }
  };

  /* A window can stay open for days, and a payment day passes. */
  const [day, setDay] = useState(today);
  useEffect(() => {
    const check = () => {
      if (today() === day) return;
      setDay(today());
      setLoans((ls) => opened(ls));
    };
    const timer = setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  }, [day]);

  /* A change that is not on the server yet would be lost with the page. */
  const pending = saveState === "saving" || saveState === "error";
  useEffect(() => {
    if (!pending) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);

  /* Saves run one after the other and only the newest list is sent, so an old one never lands last. */
  const queue = useRef<{ busy: boolean; next: Loan[] | null }>({ busy: false, next: null });
  const persist = async (list: Loan[]) => {
    const q = queue.current;
    q.next = list;
    if (q.busy) return;
    q.busy = true;
    setSaveState("saving");
    try {
      while (q.next) {
        const current: Loan[] = q.next;
        q.next = null;
        await save(current);
      }
      setSaveState("saved");
    } catch (err) {
      setSaveState("error");
      setSaveError({ message: err instanceof Error ? err.message : "", status: err instanceof ApiError ? err.status : 0 });
    } finally {
      q.busy = false;
    }
  };

  const change = (next: Loan[]) => {
    setLoans(next);
    if (!demo) void persist(next);
  };

  /* The first real loan replaces the example. A loan with a known id takes the place of the old one. */
  const add = (added: Loan[]) => {
    const base = demo ? [] : loans;
    const known = new Set(base.map((l) => l.id));
    const fresh = added.filter((l) => !known.has(l.id));
    const next = [...base.map((l) => added.find((n) => n.id === l.id) ?? l), ...fresh.map((l, i) => ({ ...l, priority: base.length + i }))];
    setDemo(false);
    setLoans(next);
    void persist(next);
  };

  const upsertLoan = (loan: Loan) => {
    if (loans.some((l) => l.id === loan.id)) change(loans.map((l) => (l.id === loan.id ? loan : l)));
    else add([loan]);
  };

  const startDemo = () => { setLoans(SAMPLE_LOANS); setDemo(true); };
  const endDemo = () => { setLoans([]); setDemo(false); };

  const extraPayment = useDeferredValue(Math.max(0, parseFloat(extraInput) || 0));
  const options = optionsOf(useDeferredValue(extras));
  const optionsKey = JSON.stringify(options);
  const plans = useMemo<Plans | null>(() => {
    if (!loans.some(inPlan)) return null;
    return {
      baseline: runBaselineSimulation(loans, undefined, options),
      snowball: runPayoffSimulation(loans, extraPayment, "snowball", [], options),
      avalanche: runPayoffSimulation(loans, extraPayment, "avalanche", [], options),
      manual: null,
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loans, extraPayment, optionsKey, day]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const start = useMemo(() => planStart(loans), [loans, day]);

  const plan = plans?.[strategy] ?? null;
  const baselinePlan = plans?.baseline ?? null;
  const outside = loans.filter((l) => (l.status === "grace" || l.status === "frozen") && !inPlan(l) && l.currentBalance > 0);
  const assumed = assumedText(options);
  const behind = demo ? [] : loans.flatMap((l) => { const next = movedOn(l); return next ? [{ loan: l, now: next.currentBalance }] : []; });
  const moveOn = () => change(loans.map((l) => movedOn(l) ?? l));

  const exportJSON = () => {
    const blob = new Blob([JSON.stringify(loans, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${exportName}.json`; a.click();
    URL.revokeObjectURL(url);
  };

  const importJSON = () => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = ".json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      let data: Loan[] | null = null;
      let problem: string | null = null;
      try {
        const raw = JSON.parse(await file.text());
        data = parseLoans(raw);
        if (!data && Array.isArray(raw)) problem = listProblem(raw);
      } catch { /* reported below */ }
      if (!data) { window.alert(`הקובץ לא תקין, ושום דבר לא השתנה. ${problem ?? ""}`); return; }
      data = opened(data);
      if (!demo && loans.length > 0 && !window.confirm(`הקובץ יחליף את ${loans.length === 1 ? "ההלוואה שיש" : `${loans.length} ההלוואות שיש`} עכשיו. להמשיך?`)) return;
      setDemo(false); setLoans(data); void persist(data);
    };
    input.click();
  };

  const strategyLabel = STRATEGY_OPTIONS.find((s) => s.value === strategy)?.label ?? "";
  const openNew = () => { setEditingLoan(null); setShowForm(true); };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50/30">
      {/* ── Header ── */}
      <header className="bg-white border-b border-slate-200 sm:sticky top-0 z-40 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap gap-y-2 items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-blue-600 rounded-xl flex items-center justify-center">
              <Snowflake size={20} className="text-white" />
            </div>
            <div>
              <h1 className="font-bold text-slate-800 text-lg leading-tight">כדור שלג</h1>
              <p className="text-xs text-slate-500 truncate max-w-48">{subtitle}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-1 sm:gap-2">
            <Button variant="ghost" size="sm" aria-label="שחזור מגיבוי" title="פותח קובץ גיבוי שנשמר מכאן" onClick={importJSON}>
              <FolderOpen size={16} /><span className="hidden md:inline">שחזור מגיבוי</span>
            </Button>
            <Button variant="ghost" size="sm" aria-label="גיבוי לקובץ" title="שומר את כל ההלוואות בקובץ במחשב" onClick={exportJSON}>
              <Download size={16} /><span className="hidden md:inline">גיבוי לקובץ</span>
            </Button>
            <Button variant="ghost" size="sm" aria-label="ייבוא קובץ" onClick={() => setShowImport(true)}>
              <Upload size={16} />ייבוא קובץ
            </Button>
            <Button variant="primary" size="sm" onClick={openNew}>
              <Plus size={14} />הלוואה חדשה
            </Button>
            {saveState === "saving" && <span className="flex items-center gap-1 text-xs text-slate-500"><Loader2 size={12} className="animate-spin" />שומר</span>}
            {saveState === "saved" && <span className="text-xs text-emerald-700 font-medium">✓ נשמר</span>}
            {headerExtra}
          </div>
        </div>

        {/* Tabs */}
        <div className="max-w-7xl mx-auto px-4 flex gap-1 overflow-x-auto">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                  activeTab === tab.id
                    ? "border-blue-600 text-blue-600"
                    : "border-transparent text-slate-500 hover:text-slate-700"
                }`}
              >
                <Icon size={15} />{tab.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {saveState === "error" && (
          <div role="alert" className="flex flex-wrap items-center gap-3 p-4 bg-red-50 border border-red-200 rounded-2xl text-sm text-red-800">
            <AlertTriangle size={16} className="shrink-0" />
            {saveError.status === 409 ? (
              <>
                <span className="flex-1 min-w-56">{saveError.message}. השינוי האחרון שלך לא נשמר, כדי לא למחוק את מה שהשתנה שם.</span>
                <Button variant="secondary" size="sm" onClick={exportJSON}>שמור את מה שמוצג כאן בקובץ</Button>
                <Button variant="danger" size="sm" onClick={() => { setSaveState("idle"); setTimeout(() => window.location.reload()); }}>טען את הנתונים העדכניים</Button>
              </>
            ) : (
              <>
                <span className="flex-1 min-w-56">השינוי האחרון לא נשמר. {saveError.message}{saveError.status === 401 && " נכנסים בחלון נוסף, חוזרים לכאן ומנסים לשמור שוב."}</span>
                {saveError.status === 401 && <a href="/login" target="_blank" rel="noopener" className="font-medium underline">כניסה בחלון נוסף</a>}
                <Button variant="danger" size="sm" onClick={() => void persist(loans)}>נסה לשמור שוב</Button>
              </>
            )}
          </div>
        )}
        {demo && (
          <div className="flex flex-wrap items-center gap-3 p-4 bg-amber-50 border border-amber-200 rounded-2xl text-sm text-amber-900">
            <FlaskConical size={16} className="shrink-0" />
            <span className="flex-1">אלה נתוני דוגמה ולא נשמר מהם כלום. הלוואה ראשונה שתוסיף תחליף אותם.</span>
            <Button variant="secondary" size="sm" onClick={endDemo}>סגור את הדוגמה</Button>
          </div>
        )}
        {behind.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 p-4 bg-blue-50 border border-blue-200 rounded-2xl text-sm text-blue-900">
            <Clock size={16} className="shrink-0" />
            <span className="flex-1 min-w-56">
              מאז שהוקלדה היתרה עברו תשלומים. לפי התשלומים היא אמורה להיות עכשיו:{" "}
              {behind.map(({ loan, now }, i) => <span key={loan.id}>{i > 0 && ", "}{loan.name} <strong>{formatCurrency(now)}</strong> במקום {formatCurrency(loan.currentBalance)}</span>)}.
            </span>
            <Button variant="secondary" size="sm" onClick={moveOn}>עדכן לפי התשלומים</Button>
          </div>
        )}
        {loans.length === 0 && (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center shadow-sm">
            <h2 className="font-bold text-slate-800 text-lg">עוד אין כאן הלוואות</h2>
            <p className="text-sm text-slate-500 mt-1 mb-4">מוסיפים הלוואה, או מעלים קובץ מהבנק.</p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button onClick={openNew}><Plus size={14} />הלוואה חדשה</Button>
              <Button variant="secondary" onClick={() => setShowImport(true)}><Upload size={14} />ייבוא קובץ</Button>
              <Button variant="ghost" onClick={startDemo}><FlaskConical size={14} />הצג דוגמה</Button>
            </div>
          </div>
        )}

        {/* ── Strategy bar ── */}
        {plans && (
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-end gap-4 shadow-sm">
            <div>
              <p className="text-xs text-slate-600 mb-1">איך לפרוע</p>
              <div className="flex flex-wrap gap-1">
                {STRATEGY_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  return (
                    <button
                      key={opt.value}
                      onClick={() => { setStrategy(opt.value); remember({ strategy: opt.value }); }}
                      aria-pressed={strategy === opt.value}
                      title={opt.help}
                      className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                        strategy === opt.value
                          ? "bg-blue-600 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      <Icon size={13} />{opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="flex-1 min-w-40 text-xs text-slate-600">
              תשלום נוסף בכל חודש, מעבר לתשלומים הרגילים (₪)
              <input
                type="number" min="0" inputMode="decimal" aria-label="תשלום נוסף חודשי" value={extraInput}
                disabled={strategy === "baseline"}
                onChange={(e) => { setExtraInput(e.target.value); remember({ extra: e.target.value }); }}
                className="mt-1 w-full border border-slate-300 rounded-lg px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
                placeholder="0"
              />
            </label>

            {plan && plan.unpaidLoans.length === 0 && (
              <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-700 py-1.5">
                <span>סיום: <strong className="text-blue-700">{formatDate(plan.payoffDate)}</strong></span>
                <span>ריבית: <strong className="text-amber-700">{formatCurrency(plan.totalInterest)}</strong></span>
                <span>{months(plan.totalMonths)}</span>
              </p>
            )}
            <p className="w-full text-xs text-slate-500">{STRATEGY_OPTIONS.find((o) => o.value === strategy)?.help}</p>
            <PlanExtras form={extras} options={options} loans={loans} plan={plan} extraMonthly={extraPayment} withoutPlan={strategy === "baseline"} onChange={(f) => { setExtras(f); remember({ extras: f }); }} />
          </div>
        )}

        {plan && plan.unpaidLoans.length > 0 && (
          <div role="alert" className="flex items-start gap-2 p-4 bg-red-50 border border-red-200 rounded-2xl text-sm text-red-800">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span>בתשלומים האלה לא ייגמרו: <strong>{plan.unpaidLoans.join(", ")}</strong>. צריך להגדיל את התשלום החודשי או את התשלום הנוסף.</span>
          </div>
        )}
        {plans && outside.length > 0 && (
          <p className="text-sm text-slate-600">לא נכללות בתוכנית: {outside.map((l) => `${l.name} (${l.status === "grace" ? "גרייס" : "קפוא"})`).join(", ")}. החוב עליהן, {formatCurrency(outside.reduce((s, l) => s + l.currentBalance, 0))}, נספר ביתרה הכוללת.{outside.some((l) => l.status === "grace" && !l.useSchedule) && " כדי שהלוואה בגרייס תיכנס, ממלאים בעריכה שלה מתי מתחיל התשלום המלא."}{outside.some((l) => l.status === "grace" && l.useSchedule) && " בהלוואה עם טבלה מהבנק הגרייס כבר כתוב בטבלה, ומספיק לשנות את הסטטוס לפעיל."}</p>
        )}

        {/* ── Tab content ── */}
        {activeTab === "dashboard" && (
          <Dashboard loans={loans} start={start} assume={options} assumed={assumed} optimized={strategy === "baseline" ? null : plan} baseline={baselinePlan} strategyName={strategyLabel} />
        )}

        {activeTab === "loans" && (
          <LoanTable
            loans={loans}
            start={start}
            assume={options}
            onEdit={(loan) => { setEditingLoan(loan); setShowForm(true); }}
            onDelete={(id) => change(loans.filter((l) => l.id !== id))}
            onAdd={openNew}
            onDetail={(loan) => setDetailLoan(loan)}
          />
        )}

        {activeTab === "charts" && (
          <Charts plan={plan} />
        )}

        {activeTab === "actions" && (
          <ActionPlan plan={plan} strategyName={strategyLabel} baseline={baselinePlan} assumed={assumed} feesKnown={loans.filter(inPlan).some((l) => l.prepayFee !== undefined || l.prepayPercent !== undefined)} />
        )}

        {activeTab === "scenarios" && (
          <ScenarioComparison
            baseline={baselinePlan}
            snowball={plans?.snowball ?? null}
            avalanche={plans?.avalanche ?? null}
            currentStrategy={strategy}
          />
        )}
        {plan && activeTab !== "loans" && <PlanNotes first={plan.monthlyActions[0]?.date ?? today()} loans={loans.filter(inPlan)} assumed={assumed} />}
      </main>

      {/* ── Modals ── */}
      <LoanForm
        open={showForm}
        loan={editingLoan}
        onSave={upsertLoan}
        onClose={() => { setShowForm(false); setEditingLoan(null); }}
      />

      <ImportWizard
        open={showImport}
        existing={demo ? [] : loans}
        onClose={() => setShowImport(false)}
        onImport={(imported) => { add(imported.map((l) => ({ ...l, startDate: l.startDate || today() }))); setShowImport(false); setActiveTab("loans"); }}
      />

      <LoanDetail
        open={detailLoan !== null}
        start={start}
        assume={options}
        assumed={assumed}
        loan={detailLoan}
        onSave={upsertLoan}
        onClose={() => setDetailLoan(null)}
      />
    </div>
  );
}
