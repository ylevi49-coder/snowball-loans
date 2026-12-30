"use client";
import { LogOut, Shield } from "lucide-react";
import { useEffect, useRef } from "react";
import type { Loan } from "@/types";
import { sendJson } from "@/lib/clientApi";
import { KeepSignedIn } from "./KeepSignedIn";
import { LoanWorkspace } from "./WorkspaceInBrowser";
import { Button } from "./ui/button";

/** The amounts that a person planned don't stay in the browser for the next one. */
const forget = (key: string) => { try { localStorage.removeItem(key); } catch { /* nothing was kept */ } };

export function MyWorkspace({ userId, email, isAdmin, initialLoans, version }: { userId: string; email: string; isAdmin: boolean; initialLoans: Loan[]; version: string }) {
  const saved = useRef(version);
  const memoryKey = `snowball:plan:${userId}`;
  // It used to be one place for everyone who signs in on this browser.
  useEffect(() => { forget("snowball:plan"); }, []);
  const signOut = async () => {
    try {
      await sendJson("/api/auth/sign-out", "POST", {});
      forget(memoryKey);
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
      memoryKey={memoryKey}
      save={async (loans) => { saved.current = String((await sendJson("/api/loans", "PUT", { loans, version: saved.current, userId })).version); }}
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
