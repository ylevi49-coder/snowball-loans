import { randomBytes } from "node:crypto";
import { auth } from "./auth";

const HOURS = 48;

/** One-time link where a user chooses a password. The token sits after # so it never reaches server logs. */
export async function createPasswordLink(userId: string): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  const ctx = await auth().$context;
  await ctx.internalAdapter.createVerificationValue({
    identifier: `reset-password:${token}`,
    value: userId,
    expiresAt: new Date(Date.now() + HOURS * 3600_000),
  });
  return `${process.env.APP_URL}/set-password#${token}`;
}
