"use client";
import { useEffect, useState } from "react";
import type { Loan, LoanStatus } from "@/types";
import { withNumbers } from "@/lib/editLoan";
import { loanProblem } from "@/lib/schemas";
import { today } from "@/lib/utils";
import { Modal } from "./ui/modal";
import { Button } from "./ui/button";
import { Field, numberInput, statusOptions } from "./ui/field";
import { GraceFields, MoreTerms, termsForm, termsOfForm, type TermsForm } from "./LoanTerms";
import { scheduleOf } from "@/lib/schedule";

interface LoanFormProps {
  open: boolean;
  onClose: () => void;
  onSave: (loan: Loan) => void;
  loan?: Loan | null;
}

const EMPTY = { name: "", originalAmount: "", currentBalance: "", annualInterestRate: "", monthlyPayment: "", status: "active" as LoanStatus, notes: "" };
type Form = typeof EMPTY;
const formOf = (l: Loan): Form => ({
  name: l.name, originalAmount: String(l.originalAmount), currentBalance: String(l.currentBalance), annualInterestRate: String(l.annualInterestRate),
  monthlyPayment: String(l.monthlyPayment), status: l.status, notes: l.notes ?? "",
});

export function LoanForm({ open, onClose, onSave, loan }: LoanFormProps) {
  const [form, setForm] = useState<Form>(EMPTY);
  const [terms, setTerms] = useState<TermsForm>(termsForm());
  const [problem, setProblem] = useState("");
  const start = loan ? formOf(loan) : EMPTY;

  useEffect(() => {
    setForm(loan ? formOf(loan) : EMPTY);
    setTerms(termsForm(loan));
    setProblem("");
  }, [loan, open]);

  const set = (field: keyof Form, value: string) => setForm((f) => ({ ...f, [field]: value }));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numbers = { currentBalance: Number(form.currentBalance), annualInterestRate: Number(form.annualInterestRate), monthlyPayment: Number(form.monthlyPayment) };
    const base: Loan = loan ?? { id: crypto.randomUUID(), name: "", originalAmount: 0, ...numbers, status: "active", priority: 99, startDate: today(), balanceDate: today() };
    const next: Loan = {
      ...withNumbers(base, numbers),
      ...termsOfForm(terms, form.status),
      name: form.name.trim() || "הלוואה חדשה",
      originalAmount: Number(form.originalAmount) || numbers.currentBalance,
      status: form.status,
      notes: form.notes,
    };
    const wrong = loanProblem(next);
    if (wrong) { setProblem(wrong); return; }
    onSave(next);
    onClose();
  };

  const number = (label: string, key: "originalAmount" | "currentBalance" | "annualInterestRate" | "monthlyPayment", help?: string, required = true) => (
    <Field label={label} help={help}>
      {(p) => <input {...p} {...numberInput} max={key === "annualInterestRate" ? 100 : undefined} required={required} value={form[key]} onChange={(e) => set(key, e.target.value)} />}
    </Field>
  );

  const termsProps = { form: terms, status: form.status, hasTable: Boolean(loan && scheduleOf(loan)), onChange: setTerms };
  return (
    <Modal open={open} onClose={onClose} title={loan ? "עריכת הלוואה" : "הוספת הלוואה"} unsaved={JSON.stringify([form, terms]) !== JSON.stringify([start, termsForm(loan)])}>
      <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-4">
        <Field label="שם ההלוואה">
          {(p) => <input {...p} type="text" maxLength={200} value={form.name} placeholder="למשל: משכנתא, הלוואת רכב" onChange={(e) => set("name", e.target.value)} />}
        </Field>
        {number("יתרה נוכחית (₪)", "currentBalance", loan?.useSchedule ? "אחרי תשלום נוסף מקלידים כאן את היתרה החדשה, והחישוב ממשיך לפי הטבלה של הבנק." : undefined)}
        {number("ריבית שנתית (%)", "annualInterestRate", "הריבית הנומינלית הכוללת. בפריים: ריבית הפריים ועוד המרווח.")}
        {number("תשלום חודשי (₪)", "monthlyPayment")}
        {number("סכום מקורי (₪)", "originalAmount", "לא חובה.", false)}
        {loan?.useSchedule && <p className="text-xs text-slate-600">שינוי של הריבית או של התשלום יעצור את החישוב לפי הטבלה של הבנק.</p>}
        <Field label="סטטוס" help={form.status === "frozen" ? "ההלוואה נספרת בחוב הכולל, אבל לא נכנסת לתוכנית עד שתחזור להיות פעילה." : undefined}>
          {(p) => <select {...p} value={form.status} onChange={(e) => set("status", e.target.value)}>{statusOptions}</select>}
        </Field>
        <GraceFields {...termsProps} />
        <MoreTerms {...termsProps} />
        <Field label="הערות">
          {(p) => <textarea {...p} rows={2} maxLength={2000} value={form.notes} onChange={(e) => set("notes", e.target.value)} />}
        </Field>
        {problem && <p role="alert" className="text-sm text-red-700">{problem}</p>}
        <div className="flex justify-end gap-3 pt-2">
          <Button type="button" variant="secondary" onClick={onClose}>ביטול</Button>
          <Button type="submit" variant="success">{loan ? "שמור שינויים" : "הוסף הלוואה"}</Button>
        </div>
      </form>
    </Modal>
  );
}
