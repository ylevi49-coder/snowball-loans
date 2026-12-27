import { NextResponse } from "next/server";
import { fail, guarded, readJson } from "@/lib/api";
import { parseLoans } from "@/lib/schemas";
import { saveLoans } from "@/lib/loansRepo";

export const PUT = guarded(async (req, user) => {
  const loans = parseLoans(await readJson(req, 5_000_000));
  if (!loans) return fail("נתוני ההלוואות לא תקינים ולא נשמרו", 400);
  await saveLoans(user.id, loans);
  return NextResponse.json({ ok: true });
});
