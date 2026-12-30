"use client";
import { ArrowRight, Shield } from "lucide-react";
import { useRef } from "react";
import type { Loan } from "@/types";
import { sendJson } from "@/lib/clientApi";
import { KeepSignedIn } from "./KeepSignedIn";
import { LoanWorkspace } from "./WorkspaceInBrowser";

export function AdminUserWorkspace({ userId, email, initialLoans, version }: { userId: string; email: string; initialLoans: Loan[]; version: string }) {
  const saved = useRef(version);
  return (
    <>
      <KeepSignedIn />
      <div className="bg-purple-600 text-white text-xs px-4 py-1.5 flex flex-wrap items-center gap-2 justify-center">
        <Shield size={12} />
        <span>מצב ניהול: החשבון של <strong dir="ltr">{email}</strong></span>
        <a href="/admin" className="flex items-center gap-1 underline underline-offset-2 hover:no-underline">
          <ArrowRight size={11} /> חזרה לפאנל ניהול
        </a>
      </div>
      <LoanWorkspace
        initialLoans={initialLoans}
        subtitle={email}
        exportName={`הלוואות-${email}`}
        memoryKey={`snowball:plan:${userId}`}
        save={async (loans) => { saved.current = String((await sendJson("/api/admin/action", "POST", { action: "update_loans", userId, loans, version: saved.current })).version); }}
      />
    </>
  );
}
