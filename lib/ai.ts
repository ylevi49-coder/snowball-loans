import Anthropic from "@anthropic-ai/sdk";
import { db } from "./db";

const DAILY_LIMIT = 30;

/** null when no key is set. Everything except file reading by AI works without it. */
export function aiClient(): Anthropic | null {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  return apiKey ? new Anthropic({ apiKey, timeout: 15 * 60_000 }) : null;
}

export const aiModel = () => process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";

/** Does this person have AI calls left today? Asked before a large file is read. */
export async function hasAiCall(userId: string): Promise<boolean> {
  const { rows } = await db().query("select 1 from ai_calls where user_id = $1 and day = current_date and calls >= $2", [userId, DAILY_LIMIT]);
  return rows.length === 0;
}

/** Counts one AI call. False when this user has used up today's calls. One statement, so calls at the same moment all count. */
export async function takeAiCall(userId: string): Promise<boolean> {
  const { rows } = await db().query(
    `insert into ai_calls (user_id, day, calls) values ($1, current_date, 1)
     on conflict (user_id, day) do update set calls = ai_calls.calls + 1 where ai_calls.calls < $2 returning calls`,
    [userId, DAILY_LIMIT]
  );
  return rows.length > 0;
}

export function answerJson(message: Anthropic.Message): Record<string, unknown> {
  const text = message.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const parsed: unknown = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  if (typeof parsed !== "object" || parsed === null) throw new Error("AI answer is not an object");
  return parsed as Record<string, unknown>;
}
