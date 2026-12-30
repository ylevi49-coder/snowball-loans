"use client";
import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";

/** The plans are calculated only in the browser of the person who looks at them. A long list must not hold up the server for everyone. */
export const LoanWorkspace = dynamic(() => import("./LoanWorkspace").then((m) => m.LoanWorkspace), {
  ssr: false,
  loading: () => (
    <div role="status" className="min-h-screen flex items-center justify-center gap-2 text-sm text-slate-500">
      <Loader2 size={16} className="animate-spin" />טוען את ההלוואות
    </div>
  ),
});
