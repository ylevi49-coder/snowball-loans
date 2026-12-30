import { db } from "./db";
import type { Loan } from "@/types";

/** The moment of the last save, exact to a millionth of a second. Empty when nothing was saved yet. */
const VERSION = "(extract(epoch from updated_at) * 1000000)::bigint::text";

export async function getLoans(userId: string): Promise<{ loans: Loan[]; version: string }> {
  const { rows } = await db().query(`select data, ${VERSION} as version from loans where user_id = $1`, [userId]);
  return { loans: rows[0]?.data ?? [], version: rows[0]?.version ?? "" };
}

/**
 * One row per user: the primary key makes a second copy impossible.
 * With the version that the screen was opened with, a list that changed elsewhere since is not overwritten.
 * Returns the new version, or null when it changed.
 */
export async function saveLoans(userId: string, loans: Loan[], version?: string): Promise<string | null> {
  const data = JSON.stringify(loans);
  const { rows } =
    version === undefined
      ? await db().query(
          `insert into loans (user_id, data, updated_at) values ($1, $2::jsonb, clock_timestamp())
           on conflict (user_id) do update set data = excluded.data, updated_at = excluded.updated_at returning ${VERSION.replace("updated_at", "loans.updated_at")} as version`,
          [userId, data]
        )
      : version === ""
        ? await db().query(
            `insert into loans (user_id, data, updated_at) values ($1, $2::jsonb, clock_timestamp())
             on conflict (user_id) do nothing returning ${VERSION} as version`,
            [userId, data]
          )
        : await db().query(
            `update loans set data = $2::jsonb, updated_at = clock_timestamp() where user_id = $1 and ${VERSION} = $3 returning ${VERSION} as version`,
            [userId, data, version]
          );
  if (rows[0]) return rows[0].version;
  // The same list is already there: the first try was saved and only its answer got lost.
  const same = await db().query(`select ${VERSION} as version from loans where user_id = $1 and data = $2::jsonb`, [userId, data]);
  return same.rows[0]?.version ?? null;
}

export const CHANGED_ELSEWHERE = "ההלוואות השתנו בינתיים בחלון או במכשיר אחר";
export const OTHER_ACCOUNT = "בדפדפן הזה נכנסו בינתיים לחשבון אחר";
