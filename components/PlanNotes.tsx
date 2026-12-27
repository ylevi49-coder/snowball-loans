import type { Loan } from "@/types";
import { formatDate } from "@/lib/utils";

/** What the numbers assume. Shown under every plan, because an extra payment is real money. */
export function PlanNotes({ first, loans, assumed }: { first: string; loans: Loan[]; assumed: string }) {
  const without = loans.filter((l) => l.prepayFee === undefined && l.prepayPercent === undefined);
  return (
    <details className="bg-white border border-slate-200 rounded-2xl px-4 py-3 text-sm text-slate-700">
      <summary className="cursor-pointer font-medium">איך זה מחושב, ומה לא נכלל</summary>
      <ul className="list-disc pr-5 mt-2 space-y-1">
        <li>התשלום הראשון בתוכנית הוא ב{formatDate(first)}. התאריכים הם לפי חודשים.</li>
        <li>תשלום נוסף מקצר את ההלוואה, והתשלום החודשי נשאר אותו דבר. כשעושים פירעון חלקי, כדאי לבקש מהבנק קיצור תקופה.</li>
        {without.length === loans.length
          ? <li><strong>עמלת פירעון מוקדם לא נכללת.</strong> הבנק יכול לגבות עמלה, ואפשר שידרוש סכום מינימלי לכל פירעון. אפשר למלא אותם בעריכת ההלוואה, וכדאי לבדוק מול הבנק לפני שמעבירים.</li>
          : <li>עמלות הפירעון שמילאת נכללות, והתוכנית בוחרת כל כמה זמן כדאי לפרוע.{without.length > 0 && <> <strong>בלי עמלה:</strong> {without.map((l) => l.name).join(", ")}.</>} כדאי לבדוק מול הבנק לפני שמעבירים.</li>}
        {assumed
          ? <li>החישוב מניח {assumed}, בהלוואות שמסומנות כך. זו הנחה שלך ולא תחזית.</li>
          : <li>הריבית נשארת כמו שהיא היום, ובהלוואה עם טבלה מהבנק היא הולכת לפי הטבלה. שינוי בפריים או במדד ישנה את התוצאה, ואפשר לבדוק אותו למעלה.</li>}
        <li>החיסכון הוא ההפרש מול מצב שבו כל הלוואה משלמת רק את התשלום שלה. הוא כולל את התשלום הנוסף, את התשלום החד פעמי ואת מה שמתפנה מהלוואות שנגמרו.</li>
      </ul>
    </details>
  );
}
