import type { ImportedPaymentRow } from "@/types";
import { rowOfDay } from "@/lib/schedule";
import { formatCurrency, today } from "@/lib/utils";

const money = (n?: number) => (n === undefined ? "" : Math.round(n).toLocaleString("he-IL"));

/** The payment table exactly as it came from the bank. Past payments are grey, and a changed rate stands out. */
export function ScheduleTable({ rows }: { rows: ImportedPaymentRow[] }) {
  const current = rowOfDay(rows, today());
  return (
    <div className="overflow-auto rounded-xl border border-slate-200" style={{ maxHeight: "22rem" }}>
      <table className="w-full text-sm min-w-[560px]">
        <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
          <tr>{["", "תאריך", "תשלום (₪)", "קרן (₪)", "ריבית (₪)", "ריבית שנתית", "יתרה (₪)"].map((h) => <th key={h} className="px-3 py-2 text-right text-xs font-semibold text-slate-600 whitespace-nowrap">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100 tabular-nums">
          {rows.map((r, i) => {
            const before = rows[i - 1]?.annualRate;
            const changed = before !== undefined && r.annualRate !== undefined && Math.abs(before - r.annualRate) >= 0.05;
            return (
              <tr key={i} className={i <= current ? "text-slate-400" : "text-slate-700"} title={r.balance === undefined ? undefined : `יתרה ${formatCurrency(r.balance)}`}>
                <td className="px-3 py-1.5">{i + 1}</td>
                <td className="px-3 py-1.5 whitespace-nowrap">{r.date?.split("-").reverse().join("/")}</td>
                <td className="px-3 py-1.5">{money(r.payment)}</td>
                <td className="px-3 py-1.5">{money(r.principal)}</td>
                <td className="px-3 py-1.5">{money(r.interest)}</td>
                <td className={`px-3 py-1.5 ${changed ? "font-bold text-violet-700" : ""}`}>{r.annualRate === undefined ? "" : `${r.annualRate.toFixed(2)}%`}</td>
                <td className="px-3 py-1.5 font-medium">{money(r.balance)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
