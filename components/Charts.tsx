"use client";
import { PayoffPlan, LoanSimResult } from "@/types";
import { Card } from "./ui/card";
import { formatCurrency, monthOf, months } from "@/lib/utils";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, BarChart, Bar, Cell, Legend,
} from "recharts";

interface ChartsProps {
  plan: PayoffPlan | null;
}

/** Short amounts for the side of a chart: 150 אלף, 1.2 מיליון. */
const short = (v: number) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)} מיליון` : v >= 1000 ? `${Math.round(v / 1000)} אלף` : String(Math.round(v)));

const COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#8b5cf6", "#ef4444", "#06b6d4", "#84cc16"];

export function Charts({ plan }: ChartsProps) {
  if (!plan) {
    return (
      <div className="flex items-center justify-center h-48 bg-slate-50 rounded-xl border border-dashed border-slate-200">
        <p className="text-slate-500">אין עדיין הלוואות פעילות להציג</p>
      </div>
    );
  }

  // Balance over time, from today on
  const start = plan.loanResults.reduce((s, r) => s + (r.monthlyRows[0] ? r.monthlyRows[0].balance + r.monthlyRows[0].principal : 0), 0);
  const balanceData = [
    { month: 0, date: "היום", יתרה: Math.round(start) },
    ...plan.monthlyActions.map((a) => ({ month: a.month, date: monthOf(a.date), יתרה: Math.round(a.actions.reduce((s, x) => s + x.balance, 0)) })),
  ];

  // Interest per loan
  const interestData = plan.loanResults.map((r: LoanSimResult) => ({
    name: r.loanName,
    ריבית: Math.round(r.totalInterest),
    תשלומים: Math.round(r.totalPaid),
  }));

  // Months to pay off per loan
  const payoffData = plan.loanResults.filter((r) => r.paidOffMonth > 0).map((r: LoanSimResult) => ({
    name: r.loanName,
    חודשים: r.paidOffMonth,
  }));

  return (
    <div className="space-y-6">
      <Card className="p-5">
        <h3 className="font-bold text-slate-700 mb-4">יתרת חוב לאורך זמן</h3>
        <div dir="ltr">
        <ResponsiveContainer width="100%" height={220}>
          <AreaChart data={balanceData}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
            <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={40} />
            <YAxis tick={{ fontSize: 11 }} width={72} tickFormatter={short} />
            <Tooltip formatter={(v) => formatCurrency(Number(v))} labelFormatter={(_, items) => items?.[0]?.payload?.date ?? ""} />
            <Area type="monotone" dataKey="יתרה" stroke="#3b82f6" fill="#bfdbfe" strokeWidth={2} />
          </AreaChart>
        </ResponsiveContainer>
        </div>
      </Card>

      <Card className="p-5">
        <h3 className="font-bold text-slate-700 mb-4">ריבית כוללת לפי הלוואה</h3>
        <div dir="ltr">
        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={interestData}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
            <XAxis dataKey="name" tick={{ fontSize: 10 }} />
            <YAxis tick={{ fontSize: 11 }} width={72} tickFormatter={short} />
            <Tooltip formatter={(v) => formatCurrency(Number(v))} />
            <Legend />
            <Bar dataKey="ריבית" fill="#f59e0b" radius={[4, 4, 0, 0]} />
            <Bar dataKey="תשלומים" fill="#3b82f6" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
        </div>
      </Card>

      <Card className="p-5">
        <h3 className="font-bold text-slate-700 mb-4">כמה חודשים עד הסוף, לפי הלוואה</h3>
        <div dir="ltr">
        <ResponsiveContainer width="100%" height={Math.max(180, 50 + payoffData.length * 34)}>
          <BarChart data={payoffData} layout="vertical">
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
            <XAxis type="number" tick={{ fontSize: 11 }} label={{ value: "חודשים", position: "insideBottom", offset: -2 }} />
            <YAxis dataKey="name" type="category" width={100} tick={{ fontSize: 11 }} />
            <Tooltip formatter={(v) => months(Number(v))} />
            <Bar dataKey="חודשים" radius={[0, 4, 4, 0]}>
              {payoffData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
        </div>
      </Card>
    </div>
  );
}
