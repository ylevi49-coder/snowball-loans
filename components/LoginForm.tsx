"use client";
import { useEffect, useState } from "react";
import { Loader2, LogIn } from "lucide-react";
import { AuthCard, AuthError, authButton, authInput } from "./AuthCard";

export function LoginForm() {
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  // Before the page is ready the browser would send the form by itself, with the password in the address.
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/auth/sign-in/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: String(form.get("email")).trim(), password: form.get("password") }),
      });
      if (res.ok) {
        window.location.href = "/";
        return;
      }
      setError(
        res.status === 429 ? "יותר מדי ניסיונות. אפשר לנסות שוב בעוד רבע שעה" :
        res.status >= 500 ? "שגיאה בשרת, נסה שוב" : "האימייל או הסיסמה לא נכונים"
      );
    } catch {
      setError("אין חיבור לשרת, נסה שוב");
    }
    setLoading(false);
  };

  return (
    <AuthCard title="כניסה למחשבון פירעון ההלוואות">
      <form method="post" onSubmit={submit} className="space-y-4">
        {error && <AuthError>{error}</AuthError>}
        <div>
          <label htmlFor="email" className="block text-sm font-medium text-slate-700 mb-1">אימייל</label>
          <input id="email" name="email" type="email" required autoComplete="username" dir="ltr" className={authInput} />
        </div>
        <div>
          <label htmlFor="password" className="block text-sm font-medium text-slate-700 mb-1">סיסמה</label>
          <input id="password" name="password" type="password" required autoComplete="current-password" dir="ltr" className={authInput} />
        </div>
        <button type="submit" disabled={loading || !ready} className={authButton}>
          {loading ? <Loader2 size={16} className="animate-spin" /> : <LogIn size={16} />}כניסה
        </button>
      </form>
      <p className="text-xs text-slate-500 mt-6 text-center">שכחת סיסמה? מנהל המערכת יכול לשלוח לך קישור חדש.</p>
    </AuthCard>
  );
}
