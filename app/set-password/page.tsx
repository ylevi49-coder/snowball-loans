"use client";
import { useEffect, useState } from "react";
import { CheckCircle, KeyRound, Loader2 } from "lucide-react";
import { AuthCard, AuthError, authButton, authInput } from "@/components/AuthCard";

const MIN = 12;

export default function SetPasswordPage() {
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);

  // The token sits after # in the link, so it is never sent to a log. Take it and clear the address bar.
  useEffect(() => {
    const t = window.location.hash.slice(1);
    if (t) window.history.replaceState(null, "", window.location.pathname);
    setToken((old) => old || t);
  }, []);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const password = String(form.get("password"));
    if (password.length < MIN) return setError(`הסיסמה צריכה להיות באורך ${MIN} תווים לפחות`);
    if (password !== form.get("repeat")) return setError("שתי הסיסמאות לא זהות");
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newPassword: password, token }),
      });
      if (res.ok) setDone(true);
      else setError(res.status === 429 ? "יותר מדי ניסיונות. אפשר לנסות שוב בעוד רבע שעה" : res.status >= 500 ? "שגיאה בשרת, נסה שוב" : "הקישור כבר נוצל או שפג תוקפו. צריך לבקש חדש");
    } catch {
      setError("אין חיבור לשרת, נסה שוב");
    }
    setLoading(false);
  };

  if (done) {
    return (
      <AuthCard title="הסיסמה נשמרה">
        <CheckCircle size={40} className="text-emerald-500 mx-auto mb-4" />
        <a href="/login" className={authButton}>לכניסה</a>
      </AuthCard>
    );
  }
  return (
    <AuthCard title="בחירת סיסמה">
      {token === "" ? (
        <AuthError>הקישור לא שלם. פתח את הקישור המלא שקיבלת.</AuthError>
      ) : (
        <form method="post" onSubmit={submit} className="space-y-4">
          {error && <AuthError>{error}</AuthError>}
          <div>
            <label htmlFor="password" className="block text-sm font-medium text-slate-700 mb-1">סיסמה חדשה, {MIN} תווים לפחות</label>
            <input id="password" name="password" type="password" required minLength={MIN} maxLength={128} autoComplete="new-password" dir="ltr" className={authInput} />
          </div>
          <div>
            <label htmlFor="repeat" className="block text-sm font-medium text-slate-700 mb-1">שוב אותה סיסמה</label>
            <input id="repeat" name="repeat" type="password" required maxLength={128} autoComplete="new-password" dir="ltr" className={authInput} />
          </div>
          <button type="submit" disabled={loading || !token} className={authButton}>
            {loading ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />}שמור סיסמה
          </button>
        </form>
      )}
    </AuthCard>
  );
}
