import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { fail, guarded, withJson } from "@/lib/api";
import { db } from "@/lib/db";
import { createPasswordLink, dropPasswordLinks } from "@/lib/passwordLink";
import { LOANS_BODY, parseLoans } from "@/lib/schemas";
import { CHANGED_ELSEWHERE, saveLoans } from "@/lib/loansRepo";

const userId = z.string().min(1).max(100);
const email = z.email().max(200).transform((e) => e.toLowerCase());
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create_user"), email }),
  z.object({ action: z.literal("password_link"), userId }),
  z.object({ action: z.literal("ban_user"), userId }),
  z.object({ action: z.literal("unban_user"), userId }),
  z.object({ action: z.literal("clear_loans"), userId }),
  z.object({ action: z.literal("delete_user"), userId }),
  z.object({ action: z.literal("update_email"), userId, email }),
  z.object({ action: z.literal("update_loans"), userId, loans: z.unknown(), version: z.string().max(30).optional() }),
]);

const isDuplicate = (err: unknown) => (err as { code?: string }).code === "23505";

export const POST = guarded(
  (req, admin) => withJson(req, admin, LOANS_BODY, async (json) => {
    const parsed = bodySchema.safeParse(json);
    if (!parsed.success) return fail("הבקשה לא תקינה", 400);
    const body = parsed.data;
    const ok = (message: string, extra: object = {}) => NextResponse.json({ ok: true, message, ...extra });

    if (body.action === "create_user") {
      const id = randomUUID();
      try {
        await db().query(`insert into users (id, name, email, "emailVerified") values ($1, $2, $2, true)`, [id, body.email]);
      } catch (err) {
        if (isDuplicate(err)) return fail("כבר יש משתמש עם האימייל הזה", 409);
        throw err;
      }
      return ok("המשתמש נוצר", { link: await createPasswordLink(id) });
    }

    const found = await db().query("select 1 from users where id = $1", [body.userId]);
    if (found.rowCount === 0) return fail("המשתמש לא נמצא", 404);
    if (body.userId === admin.id && (body.action === "ban_user" || body.action === "delete_user")) {
      return fail("אי אפשר לחסום או למחוק את החשבון שלך", 400);
    }

    switch (body.action) {
      case "password_link":
        return ok("הקישור מוכן", { link: await createPasswordLink(body.userId) });
      case "ban_user":
        await db().query("update users set banned = true where id = $1", [body.userId]);
        await db().query(`delete from sessions where "userId" = $1`, [body.userId]);
        await dropPasswordLinks(body.userId);
        return ok("המשתמש נחסם");
      case "unban_user":
        await db().query("update users set banned = false where id = $1", [body.userId]);
        return ok("החסימה הוסרה");
      case "clear_loans":
        await db().query("delete from loans where user_id = $1", [body.userId]);
        return ok("נתוני ההלוואות נמחקו");
      case "delete_user":
        await db().query("delete from users where id = $1", [body.userId]);
        return ok("המשתמש נמחק לחלוטין");
      case "update_email":
        try {
          await db().query(`update users set email = $2, name = $2, "updatedAt" = now() where id = $1`, [body.userId, body.email]);
        } catch (err) {
          if (isDuplicate(err)) return fail("כבר יש משתמש עם האימייל הזה", 409);
          throw err;
        }
        await dropPasswordLinks(body.userId);
        return ok("האימייל עודכן. קישורים קודמים לבחירת סיסמה כבר לא עובדים");
      case "update_loans": {
        const loans = parseLoans(body.loans);
        if (!loans) return fail("נתוני ההלוואות לא תקינים ולא נשמרו", 400);
        const version = await saveLoans(body.userId, loans, body.version);
        if (version === null) return fail(CHANGED_ELSEWHERE, 409);
        return ok("ההלוואות עודכנו", { version });
      }
    }
  }),
  { admin: true }
);
