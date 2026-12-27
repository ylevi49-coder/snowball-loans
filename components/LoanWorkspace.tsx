"use client";
import { useRef, useState, type ReactNode } from "react";
import type { Loan, PayoffPlan, PayoffStrategy } from "@/types";
import { runPayoffSimulation, runBaselineSimulation } from "@/lib/snowballEngine";
import { SAMPLE_LOANS } from "@/lib/sampleLoans";
import { parseLoans } from "@/lib/schemas";
import { atToday } from "@/lib/schedule";
import { formatDate, today } from "@/lib/utils";
import { Dashboard } from "@/components/Dashboard";
import { LoanTable } from "@/components/LoanTable";
import { LoanForm } from "@/components/LoanForm";
import { LoanDetail } from "@/components/LoanDetail";
import { Charts } from "@/components/Charts";
import { ActionPlan } from "@/components/ActionPlan";
import { ScenarioComparison } from "@/components/ScenarioComparison";
import { ImportWizard } from "@/components/ImportWizard";
import { Button } from "@/components/ui/button";
import {
  LayoutDashboard, CreditCard, BarChart3, ListChecks, GitCompare, Upload, AlertTriangle,
  Download, Save, Plus, Snowflake, TrendingDown, Minus, Loader2, FlaskConical,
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

const STRATEGY_OPTIONS: { value: LocalStrategy; label: string; icon: typeof Snowflake }[] = [
  { value: "snowball",  label: "כדור שלג",      icon: Snowflake   },
  { value: "avalanche", label: "מפולת",          icon: TrendingDown },
  { value: "baseline",  label: "ללא אסטרטגיה",  icon: Minus        },
];

type SaveState = "idle" | "saving" | "saved" | "error";

interface Props {
  initialLoans: Loan[];
  subtitle: string;
  exportName: string;
  /** Saves the whole list. Throws with a message for the person when it did not save. */
  save: (loans: Loan[]) => Promise<void>;
  headerExtra?: ReactNode;
}

/** The whole loans screen. The person's own page and the admin's view of a user both use it. */
export function LoanWorkspace({ initialLoans, subtitle, exportName, save, headerExtra }: Props) {
  const [loans, setLoans] = useState<Loan[]>(() => initialLoans.map((l) => atToday(l)));
  const [demo, setDemo] = useState(false);
  const [activeTab, setActiveTab] = useState<TabId>("dashboard");
  const [strategy, setStrategy] = useState<LocalStrategy>("snowball");
  const [extraInput, setExtraInput] = useState("0");
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [editingLoan, setEditingLoan] = useState<Loan | null>(null);
  const [detailLoan, setDetailLoan] = useState<Loan | null>(null);
  const [plans, setPlans] = useState<Record<LocalStrategy, PayoffPlan | null> | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [saveError, setSaveError] = useState("");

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
      setSaveError(err instanceof Error ? err.message : "");
    } finally {
      q.busy = false;
    }
  };

  const change = (next: Loan[], opts: { keepPlan?: boolean } = {}) => {
    setLoans(next);
    if (!opts.keepPlan) setPlans(null);
    if (!demo) void persist(next);
  };

  /* The first real loan replaces the example. */
  const add = (added: Loan[]) => {
    const base = demo ? [] : loans;
    const next = [...base, ...added.map((l, i) => ({ ...l, priority: base.length + i }))];
    setDemo(false);
    setLoans(next);
    setPlans(null);
    void persist(next);
  };

  const upsertLoan = (loan: Loan) => {
    if (loans.some((l) => l.id === loan.id)) change(loans.map((l) => (l.id === loan.id ? loan : l)));
    else add([loan]);
  };

  const startDemo = () => { setLoans(SAMPLE_LOANS); setDemo(true); setPlans(null); };
  const endDemo = () => { setLoans([]); setDemo(false); setPlans(null); };

  const active = loans.filter((l) => l.status === "active" && l.currentBalance > 0);
  const extraPayment = Math.max(0, parseFloat(extraInput) || 0);

  const calculate = () => {
    if (active.length === 0) return;
    setPlans({
      baseline: runBaselineSimulation(active),
      snowball: runPayoffSimulation(active, extraPayment, "snowball"),
      avalanche: runPayoffSimulation(active, extraPayment, "avalanche"),
      manual: null,
    });
  };

  const plan = plans?.[strategy] ?? null;
  const baselinePlan = plans?.baseline ?? null;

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
      try { data = parseLoans(JSON.parse(await file.text())); } catch { /* reported below */ }
      if (!data) { window.alert("הקובץ לא תקין, ושום דבר לא השתנה"); return; }
      if (!demo && loans.length > 0 && !window.confirm(`הקובץ יחליף את ${loans.length} ההלוואות שיש עכשיו. להמשיך?`)) return;
      setDemo(false); setLoans(data); setPlans(null); void persist(data);
    };
    input.click();
  };

  const strategyLabel = STRATEGY_OPTIONS.find((s) => s.value === strategy)?.label ?? "";
  const openNew = () => { setEditingLoan(null); setShowForm(true); };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50/30">
      {/* ── Header ── */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-40 shadow-sm">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap gap-y-2 items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 bg-blue-600 rounded-xl flex items-center justify-center">
              <Snowflake size={20} className="text-white" />
            </div>
            <div>
              <h1 className="font-bold text-slate-800 text-lg leading-tight">כדור שלג</h1>
              <p className="text-xs text-slate-400 truncate max-w-48">{subtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" aria-label="טען JSON" onClick={importJSON}>
              <Download size={14} /><span className="hidden sm:inline">טען JSON</span>
            </Button>
            <Button variant="ghost" size="sm" aria-label="שמור JSON" onClick={exportJSON}>
              <Save size={14} /><span className="hidden sm:inline">שמור JSON</span>
            </Button>
            <Button variant="ghost" size="sm" aria-label="ייבוא קובץ" onClick={() => setShowImport(true)}>
              <Upload size={14} /><span className="hidden sm:inline">ייבוא קובץ</span>
            </Button>
            <Button variant="primary" size="sm" onClick={openNew}>
              <Plus size={14} />הלוואה חדשה
            </Button>
            {saveState === "saving" && <span className="flex items-center gap-1 text-xs text-slate-400"><Loader2 size={12} className="animate-spin" />שומר</span>}
            {saveState === "saved" && <span className="text-xs text-emerald-600 font-medium">✓ נשמר</span>}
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
            <span className="flex-1">השינוי האחרון לא נשמר. {saveError}</span>
            <Button variant="danger" size="sm" onClick={() => void persist(loans)}>נסה לשמור שוב</Button>
          </div>
        )}
        {demo && (
          <div className="flex flex-wrap items-center gap-3 p-4 bg-amber-50 border border-amber-200 rounded-2xl text-sm text-amber-900">
            <FlaskConical size={16} className="shrink-0" />
            <span className="flex-1">אלה נתוני דוגמה ולא נשמר מהם כלום. הלוואה ראשונה שתוסיף תחליף אותם.</span>
            <Button variant="secondary" size="sm" onClick={endDemo}>סגור את הדוגמה</Button>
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
        <div className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-wrap items-center gap-4 shadow-sm">
          <div>
            <p className="text-xs text-slate-500 mb-1">אסטרטגיה</p>
            <div className="flex flex-wrap gap-1">
              {STRATEGY_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                return (
                  <button
                    key={opt.value}
                    onClick={() => setStrategy(opt.value)}
                    aria-pressed={strategy === opt.value}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                      strategy === opt.value
                        ? "bg-blue-600 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    <Icon size={13} />{opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 min-w-40">
            <p className="text-xs text-slate-500 mb-1">תשלום נוסף חודשי (₪)</p>
            <input
              type="number" min="0" inputMode="decimal" aria-label="תשלום נוסף חודשי" value={extraInput}
              onChange={(e) => { setExtraInput(e.target.value); setPlans(null); }}
              className="w-full border border-slate-200 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-blue-300"
              placeholder="0"
            />
          </div>

          <div className="flex items-end">
            <Button variant="primary" onClick={calculate} disabled={active.length === 0}>
              חשב תוכנית
            </Button>
          </div>

          {plan && plan.unpaidLoans.length === 0 && (
            <div className="flex flex-wrap items-center gap-4 text-sm text-slate-600 border-r border-slate-200 pr-4">
              <span>סיום: <strong className="text-blue-700">{formatDate(plan.payoffDate)}</strong></span>
              <span>ריבית: <strong className="text-amber-700">₪{plan.totalInterest.toLocaleString()}</strong></span>
              <span>{plan.totalMonths} חודשים</span>
            </div>
          )}
        </div>

        {plan && plan.unpaidLoans.length > 0 && (
          <div role="alert" className="flex items-start gap-2 p-4 bg-red-50 border border-red-200 rounded-2xl text-sm text-red-800">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span>התשלום לא מכסה את הריבית, ולכן אלה לא ייגמרו: <strong>{plan.unpaidLoans.join(", ")}</strong>. צריך להגדיל את התשלום החודשי או את התשלום הנוסף.</span>
          </div>
        )}

        {/* ── Tab content ── */}
        {activeTab === "dashboard" && (
          <Dashboard loans={loans} optimized={plan} baseline={baselinePlan} strategyName={strategyLabel} />
        )}

        {activeTab === "loans" && (
          <LoanTable
            loans={loans}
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
          <ActionPlan plan={plan} strategyName={strategyLabel} baseline={baselinePlan} />
        )}

        {activeTab === "scenarios" && (
          <ScenarioComparison
            baseline={baselinePlan}
            snowball={plans?.snowball ?? null}
            avalanche={plans?.avalanche ?? null}
            currentStrategy={strategy}
          />
        )}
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
        onClose={() => setShowImport(false)}
        onImport={(imported) => { add(imported.map((l) => ({ ...l, startDate: l.startDate || today() }))); setShowImport(false); setActiveTab("loans"); }}
      />

      <LoanDetail
        open={detailLoan !== null}
        loan={detailLoan}
        onSave={upsertLoan}
        onClose={() => setDetailLoan(null)}
      />
    </div>
  );
}
