"use client";
import { useEffect, useMemo, useState } from "react";
import type { Assumptions, Loan, LoanStatus } from "@/types";
import { withNumbers } from "@/lib/editLoan";
import { loanProblem } from "@/lib/schemas";
import { scheduleOf } from "@/lib/schedule";
import { asOpen, runBaselineSimulation } from "@/lib/snowballEngine";
import { count, formatCurrency, formatDate, monthOf, months, today, wholeMonths } from "@/lib/utils";
import { Modal } from "./ui/modal";
import { Button } from "./ui/button";
import { Field, numberInput, statusOptions } from "./ui/field";
import { GraceFields, MoreTerms, termsForm, termsOfForm, type TermsForm } from "./LoanTerms";
import { ScheduleTable } from "./ScheduleTable";
import { AlertTriangle, Calendar, RefreshCw, Sigma, TrendingDown, Wallet } from "lucide-react";

interface LoanDetailProps {
  open: boolean;
  /** The first month of the plan. */
  start: string;
  assume: Assumptions;
  assumed: string;
  loan: Loan | null;
  onSave: (loan: Loan) => void;
  onClose: () => void;
}

/** An empty field is a missing number and not 0. */
const typed = (s: string) => (s.trim() === "" ? NaN : Number(s));
const money = (n: number) => Math.round(n).toLocaleString("he-IL");

export function LoanDetail({ open, start, assume, assumed, loan, onSave, onClose }: LoanDetailProps) {
  const [name, setName] = useState("");
  const [originalAmount, setOriginalAmount] = useState("");
  const [dataDate, setDataDate] = useState(today()); // the date of the bank statement
  const [balance, setBalance] = useState(""); // the balance on that date
  const [rate, setRate] = useState("");
  const [payment, setPayment] = useState("");
  const [status, setStatus] = useState<LoanStatus>("active");
  const [notes, setNotes] = useState("");
  const [terms, setTerms] = useState<TermsForm>(termsForm());
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (!loan || !open) return;
    setName(loan.name);
    setOriginalAmount(String(loan.originalAmount || ""));
    setDataDate(today());
    setBalance(String(loan.currentBalance));
    setRate(String(loan.annualInterestRate));
    setPayment(String(loan.monthlyPayment));
    setStatus(loan.status);
    setNotes(loan.notes ?? "");
    setTerms(termsForm(loan));
    setProblem("");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loan?.id, open]); // only when another loan opens, not on every render of the screen behind

  const day = /^\d{4}-\d{2}-\d{2}$/.test(dataDate) && dataDate <= today() ? dataDate : today();

  /** The loan as it would be saved, with its balance moved on to today. */
  const edited = useMemo<Loan | null>(() => loan && {
    // What was paid since an older day depends on the grace period, so it is filled in first. A bank table knows its own.
    ...withNumbers(scheduleOf(loan) ? { ...loan, ...termsOfForm(terms, status) } : { ...loan, status, ...termsOfForm(terms, status) }, { currentBalance: typed(balance), annualInterestRate: typed(rate), monthlyPayment: typed(payment) }, day),
    name: name.trim() || "הלוואה",
    originalAmount: Number(originalAmount) || typed(balance),
    notes,
  }, [loan, balance, rate, payment, day, name, originalAmount, notes, terms, status]);

  const valid = edited !== null && loanProblem(edited) === null;
  const plan = useMemo(() => (valid ? runBaselineSimulation([asOpen(edited!)], start, assume) : null), // eslint-disable-next-line react-hooks/exhaustive-deps
    [valid, edited, start, assume.primeChange, assume.indexYearly]);

  if (!loan || !edited) return null;

  const rows = plan?.loanResults[0]?.monthlyRows ?? [];
  const ends = plan !== null && plan.unpaidLoans.length === 0;
  const bankRows = loan.importedSchedule;
  const followsBank = scheduleOf(edited) !== null;
  const asBank = followsBank && edited.ownBalance === undefined;
  const elapsed = wholeMonths(day, today());
  const monthlyInterest = (edited.currentBalance * edited.annualInterestRate) / 1200;
  const hasOther = plan !== null && Math.abs(plan.totalOther) > Math.max(20, plan.totalPaid / 1000);
  // A finished loan becomes "paid" by itself, unless the person chose another status.
  const finalStatus = status === loan.status ? (edited.status === "paid" ? "paid" : status) : status;
  const changed = JSON.stringify({ ...edited, status: finalStatus }) !== JSON.stringify({ ...loan, name: loan.name.trim() || "הלוואה", originalAmount: loan.originalAmount || loan.currentBalance, notes: loan.notes ?? "" });

  const handleSave = () => {
    const next = { ...edited, status: finalStatus };
    const wrong = loanProblem(next);
    if (wrong) { setProblem(wrong); return; }
    onSave(next);
    onClose();
  };

  const cards = [
    { icon: <Calendar size={14} className="text-blue-600" />, label: "זמן לסיום", value: months(plan?.totalMonths ?? 0), sub: plan ? formatDate(plan.payoffDate) : "" },
    { icon: <TrendingDown size={14} className="text-amber-600" />, label: "ריבית עד הסוף", value: formatCurrency(plan?.totalInterest ?? 0), sub: hasOther ? `ועוד ${formatCurrency(plan!.totalOther)} הצמדה ועמלות` : "מהיום" },
    { icon: <Wallet size={14} className="text-emerald-700" />, label: "ריבית בתשלום הבא", value: formatCurrency(rows[0]?.interest ?? 0), sub: `קרן: ${formatCurrency(rows[0]?.principal ?? 0)}` },
    { icon: <Sigma size={14} className="text-violet-600" />, label: "סך התשלומים שנשארו", value: formatCurrency(plan?.totalPaid ?? 0), sub: "מהיום ועד הסוף" },
  ];

  return (
    <Modal open={open} onClose={onClose} title={`פרטי הלוואה: ${name || loan.name}`} size="full" unsaved={changed}>
      <div className="p-4 sm:p-5 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Field label="שם ההלוואה">{(p) => <input {...p} type="text" maxLength={200} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="ריבית שנתית (%)">{(p) => <input {...p} {...numberInput} max={100} value={rate} onChange={(e) => setRate(e.target.value)} />}</Field>
          <Field label="תשלום חודשי (₪)">{(p) => <input {...p} {...numberInput} value={payment} onChange={(e) => setPayment(e.target.value)} />}</Field>
          <Field label="סכום מקורי (₪)">{(p) => <input {...p} {...numberInput} value={originalAmount} onChange={(e) => setOriginalAmount(e.target.value)} />}</Field>
          <Field label="יתרה (₪)">{(p) => <input {...p} {...numberInput} value={balance} onChange={(e) => setBalance(e.target.value)} />}</Field>
          <Field label="היתרה נכונה לתאריך" help="אם הנתון מהבנק ישן, מקלידים את התאריך שלו.">{(p) => <input {...p} type="date" max={today()} value={dataDate} onChange={(e) => setDataDate(e.target.value)} />}</Field>
          <Field label="סטטוס">{(p) => <select {...p} value={status} onChange={(e) => setStatus(e.target.value as LoanStatus)}>{statusOptions}</select>}</Field>
          <Field label="הערות">{(p) => <input {...p} type="text" maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
        </div>

        <GraceFields form={terms} status={status} hasTable={scheduleOf(loan) !== null} onChange={setTerms} />
        <MoreTerms form={terms} status={status} hasTable={scheduleOf(loan) !== null} onChange={setTerms} />
        {assumed && <p className="text-sm text-slate-600">החישוב כאן כולל את ההנחה שבתוכנית: {assumed}. היא משפיעה רק על הלוואות פריים וצמודות.</p>}

        {valid && day < today() && (
          <p className="flex items-start gap-2 p-3 bg-blue-50 border border-blue-200 rounded-xl text-sm text-blue-900">
            <RefreshCw size={15} className="shrink-0 mt-0.5" />
            <span>מאז {day.split("-").reverse().join("/")} {!followsBank && (status === "frozen" || (status === "grace" && !terms.graceEnd)) ? "לא הורדנו תשלומים, כי ההלוואה לא פעילה" : followsBank ? "ירדו התשלומים שבטבלה" : elapsed === 0 ? "לא עבר תשלום" : elapsed === 1 ? "עבר תשלום אחד" : `עברו ${elapsed} תשלומים`}, והיתרה המחושבת להיום היא <strong>{formatCurrency(edited.currentBalance)}</strong>.</span>
          </p>
        )}

        {plan && !ends && (
          <p role="alert" className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <span>
              {edited.monthlyPayment <= monthlyInterest
                ? <>התשלום החודשי ({formatCurrency(edited.monthlyPayment)}) לא מכסה את הריבית החודשית ({formatCurrency(monthlyInterest)}), ולכן ההלוואה לא תיגמר.</>
                : <>בתשלום הזה ההלוואה לא תיגמר גם אחרי 100 שנה.</>}
            </span>
          </p>
        )}

        {ends && rows.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {cards.map((k) => (
              <div key={k.label} className="bg-slate-50 border border-slate-100 rounded-xl p-3">
                <div className="flex items-center gap-1.5 text-xs text-slate-600 mb-1">{k.icon}{k.label}</div>
                <p className="font-bold text-slate-800">{k.value}</p>
                <p className="text-xs text-slate-500 mt-0.5">{k.sub}</p>
              </div>
            ))}
          </div>
        )}

        {!asBank && ends && rows.length > 0 && (
          <div>
            <h3 className="text-sm font-semibold text-slate-600 mb-2">לוח סילוקין מהיום, לפי יתרה של {formatCurrency(edited.currentBalance)}</h3>
            <div className="overflow-auto rounded-xl border border-slate-200 max-h-[22rem]" tabIndex={0} role="region" aria-label="לוח סילוקין">
              <table className="w-full text-sm min-w-[480px] tabular-nums">
                <thead className="bg-slate-50 sticky top-0">
                  <tr>{["", "חודש", "תשלום (₪)", "קרן (₪)", "ריבית (₪)", ...(hasOther ? ["הצמדה ועמלות (₪)"] : []), "יתרה (₪)"].map((h) => <th key={h} className="px-3 py-2 text-right text-xs font-semibold text-slate-600 whitespace-nowrap">{h}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  {rows.map((r) => (
                    <tr key={r.month} className={r.balance === 0 ? "bg-emerald-50 font-semibold" : ""}>
                      <td className="px-3 py-1.5 text-slate-500">{r.month}</td>
                      <td className="px-3 py-1.5 whitespace-nowrap">{monthOf(r.date)}</td>
                      <td className="px-3 py-1.5">{money(r.payment)}</td>
                      <td className="px-3 py-1.5">{money(r.principal)}</td>
                      <td className="px-3 py-1.5">{money(r.interest)}</td>
                      {hasOther && <td className="px-3 py-1.5">{money(r.other)}</td>}
                      <td className="px-3 py-1.5">{r.balance === 0 ? "שולם" : money(r.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {bankRows && (
          <div>
            <p className="text-sm text-slate-600 mb-2">
              הטבלה מהקובץ, {count(bankRows.length, "תשלום אחד", "תשלומים")}.{" "}
              {asBank ? "החישובים הולכים לפיה, כולל שינויי הריבית."
                : followsBank ? "החישובים הולכים לפי הריבית והתשלומים שבה, מהיתרה שהקלדת."
                : loan.useSchedule ? "אם תשמור את השינוי, החישובים כבר לא ילכו לפי הטבלה." : "החישובים לא הולכים לפיה, אלא לפי הריבית והתשלום שלמעלה."}
            </p>
            <ScheduleTable rows={bankRows} />
          </div>
        )}

        {!valid && !problem && <p role="alert" className="text-sm text-red-700">{loanProblem(edited)}</p>}
        {problem && <p role="alert" className="text-sm text-red-700">{problem}</p>}
        <div className="flex justify-end gap-3 pt-2 border-t border-slate-100">
          <Button variant="secondary" onClick={onClose}>ביטול</Button>
          <Button variant="success" onClick={handleSave}>שמור שינויים</Button>
        </div>
      </div>
    </Modal>
  );
}
