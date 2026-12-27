import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "כדור שלג",
  description: "מנהל הלוואות ותכנון פירעון",
};

// Every page depends on who is signed in, so nothing is built ahead of time.
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="he" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
