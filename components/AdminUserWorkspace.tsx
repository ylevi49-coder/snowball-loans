"use client";
import { ArrowRight, Shield } from "lucide-react";
import type { Loan } from "@/types";
import { sendJson } from "@/lib/clientApi";
import { LoanWorkspace } from "./LoanWorkspace";

export function AdminUserWorkspace({ userId, email, initialLoans }: { userId: string; email: string; initialLoans: Loan[] }) {
  return (
    <>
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
        save={async (loans) => { await sendJson("/api/admin/action", "POST", { action: "update_loans", userId, loans }); }}
      />
    </>
  );
}
