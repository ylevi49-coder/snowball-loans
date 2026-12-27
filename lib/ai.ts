import Anthropic from "@anthropic-ai/sdk";

const DAILY_LIMIT = 30;
const used = new Map<string, number>();

/** null when no key is set. Everything except file reading by AI works without it. */
export function aiClient(): Anthropic | null {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  return apiKey ? new Anthropic({ apiKey, timeout: 15 * 60_000 }) : null;
}

export const aiModel = () => process.env.ANTHROPIC_MODEL || "claude-sonnet-4-6";

/** Counts one AI call. False when this user has used up today's calls. Kept in memory, so a restart resets it. */
export function takeAiCall(userId: string): boolean {
  const key = `${new Date().toISOString().slice(0, 10)}:${userId}`;
  const count = used.get(key) ?? 0;
  if (count >= DAILY_LIMIT) return false;
  if (count === 0) for (const k of used.keys()) if (!k.startsWith(key.slice(0, 10))) used.delete(k);
  used.set(key, count + 1);
  return true;
}

export function answerJson(message: Anthropic.Message): Record<string, unknown> {
  const text = message.content.map((b) => (b.type === "text" ? b.text : "")).join("");
  const parsed: unknown = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  if (typeof parsed !== "object" || parsed === null) throw new Error("AI answer is not an object");
  return parsed as Record<string, unknown>;
}
