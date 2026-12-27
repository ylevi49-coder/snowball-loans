import { NextResponse } from "next/server";
import { z } from "zod";
import { fail, guarded, readJson } from "@/lib/api";
import { parseLoans } from "@/lib/schemas";
import { CHANGED_ELSEWHERE, saveLoans } from "@/lib/loansRepo";

const bodySchema = z.object({ loans: z.unknown(), version: z.string().max(30) });

export const PUT = guarded(async (req, user) => {
  const json = await readJson(req, 5_000_000);
  // A window that was open since the previous version of the app still sends only the list.
  const body = bodySchema.safeParse(json);
  const loans = parseLoans(body.success ? body.data.loans : json);
  if (!loans) return fail("נתוני ההלוואות לא תקינים ולא נשמרו", 400);
  const version = await saveLoans(user.id, loans, body.success ? body.data.version : undefined);
  if (version === null) return fail(CHANGED_ELSEWHERE, 409);
  return NextResponse.json({ ok: true, version });
});
