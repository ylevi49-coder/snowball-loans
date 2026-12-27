import { formatDate } from "@/lib/utils";

/** What the numbers assume. Shown under every plan, because an extra payment is real money. */
export function PlanNotes({ first }: { first: string }) {
  return (
    <details className="bg-white border border-slate-200 rounded-2xl px-4 py-3 text-sm text-slate-700">
      <summary className="cursor-pointer font-medium">איך זה מחושב, ומה לא נכלל</summary>
      <ul className="list-disc pr-5 mt-2 space-y-1">
        <li>התשלום הראשון בתוכנית הוא ב{formatDate(first)}. התאריכים הם לפי חודשים.</li>
        <li>תשלום נוסף מקצר את ההלוואה, והתשלום החודשי נשאר אותו דבר. כשעושים פירעון חלקי, כדאי לבקש מהבנק קיצור תקופה.</li>
        <li><strong>עמלת פירעון מוקדם לא נכללת.</strong> הבנק יכול לגבות עמלה, ואפשר שידרוש סכום מינימלי לכל פירעון. כדאי לבדוק איתו לפני שמעבירים.</li>
        <li>הריבית נשארת כמו שהיא היום, ובהלוואה עם טבלה מהבנק היא הולכת לפי הטבלה. שינוי בפריים או במדד ישנה את התוצאה.</li>
        <li>החיסכון הוא ההפרש מול מצב שבו כל הלוואה משלמת רק את התשלום שלה. הוא כולל גם את התשלום הנוסף וגם את מה שמתפנה מהלוואות שנגמרו.</li>
      </ul>
    </details>
  );
}
