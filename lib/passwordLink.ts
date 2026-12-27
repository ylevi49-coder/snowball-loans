import { randomBytes } from "node:crypto";
import { auth } from "./auth";
import { db } from "./db";

const HOURS = 48;

/** Links that were not used stop working when there is a newer one, or a password was chosen. */
export async function dropPasswordLinks(userId: string): Promise<void> {
  await db().query("delete from verifications where value = $1 and identifier like 'reset-password:%'", [userId]);
}

/** One-time link where a user chooses a password. The token sits after # so it never reaches server logs. */
export async function createPasswordLink(userId: string): Promise<string> {
  await dropPasswordLinks(userId);
  const token = randomBytes(24).toString("base64url");
  const ctx = await auth().$context;
  await ctx.internalAdapter.createVerificationValue({
    identifier: `reset-password:${token}`,
    value: userId,
    expiresAt: new Date(Date.now() + HOURS * 3600_000),
  });
  return `${process.env.APP_URL}/set-password#${token}`;
}
