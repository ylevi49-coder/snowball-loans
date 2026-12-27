# כדור שלג: מחשבון פירעון הלוואות

Next.js, ‏Postgres וכניסה עם סיסמה (Better Auth). אין הרשמה פתוחה: מנהל יוצר משתמש ומוסר לו קישור חד-פעמי לבחירת סיסמה.

- **העלאה לשרת:** Coolify, סוג בנייה Docker Compose, ‏`docker-compose.yml`. הסיסמאות נוצרות שם לבד
- **הרצה במחשב:** להעתיק את `.env.example` ל-`.env`, ואז `npm ci`, `node --env-file=.env scripts/migrate.mjs`, `npm run dev`
- **משתמש ראשון:** `node --env-file=.env scripts/create-user.mjs name@example.com admin`
- **בדיקות:** `npm test`, `npm run typecheck`. בדיקה של עותק שרץ: `tests/e2e.mjs` (רק על עותק ניסיון)

מה נמצא איפה: חישובים ב-`lib/snowballEngine.ts`, קריאת קבצים ב-`lib/importEngine.ts`, המסך ב-`components/LoanWorkspace.tsx`, הרשאות ב-`lib/api.ts`.
