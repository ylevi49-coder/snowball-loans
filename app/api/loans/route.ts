import { NextResponse } from "next/server";
import { z } from "zod";
import { fail, guarded, withJson } from "@/lib/api";
import { LOANS_BODY, parseLoans } from "@/lib/schemas";
import { CHANGED_ELSEWHERE, OTHER_ACCOUNT, saveLoans } from "@/lib/loansRepo";

const bodySchema = z.object({ loans: z.unknown(), version: z.string().max(30), userId: z.string().max(100).optional() });

export const PUT = guarded((req, user) => withJson(req, user, LOANS_BODY, async (json) => {
  // A window that was open since the previous version of the app still sends only the list.
  const body = bodySchema.safeParse(json);
  // Someone else signed in from another tab of this browser. Their account must not get these loans.
  if (body.success && body.data.userId !== undefined && body.data.userId !== user.id) return fail(OTHER_ACCOUNT, 409);
  const loans = parseLoans(body.success ? body.data.loans : json);
  if (!loans) return fail("נתוני ההלוואות לא תקינים ולא נשמרו", 400);
  const version = await saveLoans(user.id, loans, body.success ? body.data.version : undefined);
  if (version === null) return fail(CHANGED_ELSEWHERE, 409);
  return NextResponse.json({ ok: true, version });
}));
