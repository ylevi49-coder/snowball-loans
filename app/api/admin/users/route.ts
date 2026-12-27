import { NextResponse } from "next/server";
import { guarded } from "@/lib/api";
import { db } from "@/lib/db";
import type { Loan } from "@/types";

export const GET = guarded(
  async () => {
    const { rows } = await db().query(
      `select u.id, u.email, u.role, u.banned, u."createdAt", l.data, l.updated_at,
              exists (select 1 from accounts a where a."userId" = u.id and a.password is not null) as has_password,
              (select max(s."createdAt") from sessions s where s."userId" = u.id) as last_sign_in
       from users u left join loans l on l.user_id = u.id
       order by u."createdAt"`
    );
    const users = rows.map((r) => {
      const loans: Loan[] = r.data ?? [];
      return {
        id: r.id,
        email: r.email,
        created_at: r.createdAt,
        last_sign_in_at: r.last_sign_in,
        isAdmin: r.role === "admin",
        hasPassword: r.has_password,
        loanCount: loans.length,
        totalDebt: loans.filter((l) => l.status === "active").reduce((s, l) => s + l.currentBalance, 0),
        // The imported payment tables are long and the list doesn't show them.
        loans: loans.map(({ importedSchedule: _, ...l }) => l),
        updatedAt: r.updated_at,
        isBanned: r.banned,
      };
    });
    return NextResponse.json({ users });
  },
  { admin: true }
);
