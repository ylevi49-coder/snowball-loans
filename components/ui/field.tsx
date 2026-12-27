"use client";
import { useId, type ReactNode } from "react";

export const inputClass = "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500";

/** A label tied to its input, with an optional line of help under it. */
export function Field({ label, help, className, children }: { label: string; help?: string; className?: string; children: (props: { id: string; className: string; "aria-describedby"?: string }) => ReactNode }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700 mb-1">{label}</label>
      {children({ id, className: inputClass, "aria-describedby": help ? `${id}-help` : undefined })}
      {help && <p id={`${id}-help`} className="text-xs text-slate-500 mt-1">{help}</p>}
    </div>
  );
}

export const numberInput = { type: "number", min: 0, step: "any", inputMode: "decimal" } as const;
export const STATUS_LABELS = { active: "פעיל", grace: "גרייס", frozen: "קפוא", paid: "שולם" } as const;
export const statusOptions = Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>);
