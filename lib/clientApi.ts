/** Sends JSON and throws a readable message when the server refuses or can't be reached. */
export async function sendJson(url: string, method: "PUT" | "POST", body: unknown): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new Error("אין חיבור לשרת.");
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new Error(json.error ?? "שגיאה בשרת.");
  return json;
}
