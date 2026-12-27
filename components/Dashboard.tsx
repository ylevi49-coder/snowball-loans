"use client";
import { useMemo } from "react";
import type { Assumptions, Loan, PayoffPlan } from "@/types";
import { Card } from "./ui/card";
import { count, formatCurrency, months as monthsText } from "@/lib/utils";
import { NEVER, payAlone, totalDebt, totalMonthlyPayment } from "@/lib/loanEngine";
import { inPlan, savings } from "@/lib/snowballEngine";
import { TrendingDown, CreditCard, Percent, Calendar } from "lucide-react";

interface DashboardProps {
  loans: Loan[];
  /** The first month of the plan, so that months mean the same everywhere. */
  start: string;
  assume: Assumptions;
  assumed: string;
  optimized: PayoffPlan | null;
  baseline: PayoffPlan | null;
  strategyName: string;
}

export function Dashboard({ loans, start, assume, assumed, optimized, baseline, strategyName }: DashboardProps) {
  const activeLoans = loans.filter(inPlan);
  const waiting = loans.filter((l) => (l.status === "grace" || l.status === "frozen") && !inPlan(l));
  const debt = totalDebt(loans);
  const monthlyPayment = totalMonthlyPayment(loans);
  // Doesn't depend on the extra payment, so typing there stays fast.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const alone = useMemo(() => new Map(activeLoans.map((l) => [l.id, payAlone(l, start, assume)])), [loans, start, assume.primeChange, assume.indexYearly]);
  const interests = activeLoans.map((l) => alone.get(l.id)?.interest ?? null);
  const neverEnds = interests.filter((i) => i === null).length;
  const totalInterest = interests.reduce<number>((s, i) => s + (i ?? 0), 0);
  const saved = savings(optimized, baseline);

  const kpis = [
    {
      icon: <CreditCard size={20} className="text-blue-600" />,
      label: "יתרה כוללת",
      value: formatCurrency(debt),
      sub: count(activeLoans.length, "הלוואה פעילה אחת", "הלוואות פעילות") + (waiting.length > 0 ? `, ועוד ${count(waiting.length, "אחת", "")} בגרייס או קפואות`.replace(/ {2,}/g, " ") : ""),
      color: "border-blue-200 bg-blue-50",
    },
    {
      icon: <TrendingDown size={20} className="text-emerald-600" />,
      label: "תשלום חודשי",
      value: formatCurrency(monthlyPayment),
      sub: assumed ? "היום, לפני השינוי שהנחת" : "סך ההלוואות הפעילות",
      color: "border-emerald-200 bg-emerald-50",
    },
    {
      icon: <Percent size={20} className="text-amber-600" />,
      label: "ריבית עתידית",
      value: neverEnds > 0 && neverEnds === activeLoans.length ? "—" : formatCurrency(totalInterest),
      sub: neverEnds > 0 ? `לא כולל ${neverEnds === 1 ? "הלוואה אחת" : `${neverEnds} הלוואות`} שלא נגמרות` + "" : "אם משלמים רק את התשלום הרגיל",
      color: "border-amber-200 bg-amber-50",
    },
    {
      icon: <Calendar size={20} className="text-violet-600" />,
      label: optimized ? `חיסכון ב${strategyName}` : "חיסכון",
      value: saved && saved.interest > 0 ? formatCurrency(saved.interest) : "—",
      sub: saved && saved.months > 0 ? `${monthsText(saved.months)} מוקדם יותר` : saved && saved.interest > 0 ? "באותו מועד סיום" : optimized ? "אין חיסכון להציג. אפשר לנסות תשלום נוסף" : "בוחרים כדור שלג או מפולת כדי לראות",
      color: "border-violet-200 bg-violet-50",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpis.map((kpi) => (
          <Card key={kpi.label} className={`p-5 border ${kpi.color}`}>
            <div className="flex items-start justify-between mb-3">
              <div className="p-2 rounded-xl bg-white shadow-sm">{kpi.icon}</div>
            </div>
            <p className="text-2xl font-bold text-slate-800">{kpi.value}</p>
            <p className="text-xs text-slate-500 mt-1">{kpi.label}</p>
            <p className="text-xs text-slate-500 mt-0.5">{kpi.sub}</p>
          </Card>
        ))}
      </div>

      {activeLoans.length > 0 && (
        <Card className="p-5">
          <h3 className="font-bold text-slate-700 mb-4">פירוט הלוואות</h3>
          <div className="space-y-3">
            {activeLoans.map((loan) => {
              const months = alone.get(loan.id)?.months ?? NEVER;
              const pct = debt > 0 ? (loan.currentBalance / debt) * 100 : 0;
              return (
                <div key={loan.id}>
                  <div className="flex flex-wrap justify-between gap-x-3 text-sm mb-1">
                    <span className="font-medium text-slate-700">{loan.name}</span>
                    <span className="text-slate-500">
                      {formatCurrency(loan.currentBalance)} ({months < NEVER ? monthsText(months) : "לא נגמרת בתשלום הזה"})
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-500 rounded-full transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}
    </div>
  );
}
