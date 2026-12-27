import { db } from "./db";
import type { Loan } from "@/types";

export async function getLoans(userId: string): Promise<Loan[]> {
  const { rows } = await db().query("select data from loans where user_id = $1", [userId]);
  return rows[0]?.data ?? [];
}

/** One row per user: the primary key makes a second copy impossible. */
export async function saveLoans(userId: string, loans: Loan[]): Promise<void> {
  await db().query(
    `insert into loans (user_id, data, updated_at) values ($1, $2::jsonb, now())
     on conflict (user_id) do update set data = excluded.data, updated_at = now()`,
    [userId, JSON.stringify(loans)]
  );
}
