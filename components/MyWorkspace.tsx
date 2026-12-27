"use client";
import { LogOut, Shield } from "lucide-react";
import { useRef } from "react";
import type { Loan } from "@/types";
import { sendJson } from "@/lib/clientApi";
import { KeepSignedIn } from "./KeepSignedIn";
import { LoanWorkspace } from "./LoanWorkspace";
import { Button } from "./ui/button";

export function MyWorkspace({ email, isAdmin, initialLoans, version }: { email: string; isAdmin: boolean; initialLoans: Loan[]; version: string }) {
  const saved = useRef(version);
  const signOut = async () => {
    try {
      await sendJson("/api/auth/sign-out", "POST", {});
      window.location.href = "/login";
    } catch (err) {
      window.alert(`היציאה לא הצליחה. ${(err as Error).message}`);
    }
  };
  return (
    <>
    <KeepSignedIn />
    <LoanWorkspace
      initialLoans={initialLoans}
      subtitle="מחשבון פירעון הלוואות"
      exportName="הלוואות"
      memoryKey="snowball:plan"
      save={async (loans) => { saved.current = String((await sendJson("/api/loans", "PUT", { loans, version: saved.current })).version); }}
      headerExtra={
        <>
          {isAdmin && (
            <a href="/admin" className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-xl text-slate-600 hover:bg-slate-100">
              <Shield size={14} />ניהול
            </a>
          )}
          <Button variant="ghost" size="sm" onClick={signOut} title={email}><LogOut size={14} />יציאה</Button>
        </>
      }
    />
    </>
  );
}
