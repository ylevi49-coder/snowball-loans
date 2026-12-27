export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Sends JSON and throws a readable message when the server refuses or can't be reached. */
export async function sendJson(url: string, method: "PUT" | "POST", body: unknown): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  } catch {
    throw new ApiError("אין חיבור לשרת.", 0);
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) throw new ApiError(json.error ?? "שגיאה בשרת.", res.status);
  return json;
}
