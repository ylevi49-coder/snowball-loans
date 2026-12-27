"use client";
import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  size?: "md" | "2xl" | "full";
  /** With changes that were not saved, closing by mistake asks first. */
  unsaved?: boolean;
  children: React.ReactNode;
}

const sizeClasses = { md: "max-w-md", "2xl": "max-w-4xl", full: "max-w-6xl" };
const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])";

export function Modal({ open, onClose, title, size = "md", unsaved = false, children }: ModalProps) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const leave = () => { if (!unsaved || window.confirm("יש שינויים שלא נשמרו. לסגור בלי לשמור?")) onClose(); };
  const latest = useRef(leave);
  useEffect(() => { latest.current = leave; });

  // The keyboard moves into the dialog, stays in it, and goes back to where it was.
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") latest.current();
      if (e.key !== "Tab" || !panel.current) return;
      const items = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      const first = items[0];
      const last = items[items.length - 1];
      const inside = panel.current.contains(document.activeElement) && document.activeElement !== panel.current;
      if (e.shiftKey ? !inside || document.activeElement === first : !inside || document.activeElement === last) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={leave} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn("relative w-full bg-white rounded-2xl shadow-2xl max-h-[92vh] overflow-y-auto focus:outline-none", sizeClasses[size])}
      >
        <div className="sticky top-0 z-10 bg-white flex items-center justify-between gap-3 px-4 sm:px-6 py-3 border-b border-slate-200">
          <h2 id={titleId} className="font-bold text-slate-800 text-lg min-w-0 truncate">{title}</h2>
          <button type="button" onClick={leave} aria-label="סגור" className="p-2 rounded-xl hover:bg-slate-100 text-slate-500 hover:text-slate-700 transition-colors">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
