import { Snowflake } from "lucide-react";

export const authInput =
  "w-full border border-slate-300 rounded-xl px-4 py-3 text-sm text-left focus:outline-none focus:ring-2 focus:ring-blue-300";
export const authButton =
  "w-full flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl px-4 py-3 font-medium text-sm transition-colors disabled:opacity-60";

export function AuthCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="min-h-screen bg-gradient-to-br from-slate-50 to-blue-50/30 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg p-8 w-full max-w-sm">
        <div className="text-center mb-6">
          <div className="w-14 h-14 bg-blue-600 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <Snowflake size={28} className="text-white" />
          </div>
          <h1 className="text-2xl font-bold text-slate-800 mb-1">כדור שלג</h1>
          <p className="text-slate-500 text-sm">{title}</p>
        </div>
        {children}
      </div>
    </main>
  );
}

export function AuthError({ children }: { children: React.ReactNode }) {
  return <div role="alert" className="p-3 bg-red-50 border border-red-200 rounded-xl text-sm text-red-700">{children}</div>;
}
