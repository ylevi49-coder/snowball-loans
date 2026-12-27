// @vitest-environment jsdom
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LoanWorkspace } from "@/components/LoanWorkspace";
import { ApiError } from "@/lib/clientApi";
import type { Loan } from "@/types";

beforeAll(() => {
  // jsdom has no layout, and the charts ask for their size.
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

const loan = (name: string, extra: Partial<Loan> = {}): Loan => ({
  id: name, name, originalAmount: 12000, currentBalance: 10000, annualInterestRate: 6, monthlyPayment: 500,
  status: "active", priority: 0, startDate: "2025-01-01", ...extra,
});
const setup = (initialLoans: Loan[], save = vi.fn(async (_: Loan[]) => {})) => {
  render(<LoanWorkspace initialLoans={initialLoans} subtitle="x" exportName="x" memoryKey="test" save={save} />);
  return { save, user: userEvent.setup() };
};
async function addLoan(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getAllByRole("button", { name: "הלוואה חדשה" })[0]);
  for (const [label, value] of [["שם ההלוואה", name], ["יתרה נוכחית (₪)", "5000"], ["ריבית שנתית (%)", "4.5"], ["תשלום חודשי (₪)", "250"]]) {
    const input = screen.getByLabelText(label);
    await user.clear(input);
    await user.type(input, value);
  }
  await user.click(screen.getByRole("button", { name: "הוסף הלוואה" }));
}

test("a new person sees an empty screen, and the example is never saved", async () => {
  const { save, user } = setup([]);
  expect(screen.getByText("עוד אין כאן הלוואות")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "הצג דוגמה" }));
  expect(screen.getByText(/אלה נתוני דוגמה/)).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  await addLoan(user, "שלי");
  await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
  expect(save.mock.calls[0][0].map((l) => l.name)).toEqual(["שלי"]);
  expect(save.mock.calls[0][0][0]).toMatchObject({ currentBalance: 5000, annualInterestRate: 4.5, monthlyPayment: 250 });
});

test("a quick edit keeps the imported payment table", async () => {
  const { save, user } = setup([loan("a", { importedSchedule: [{ balance: 1 }], rateType: "variable" })]);
  await user.click(screen.getByRole("button", { name: "הלוואות" }));
  await user.click(screen.getByTitle("עריכה מהירה"));
  await user.clear(screen.getByLabelText("תשלום חודשי (₪)"));
  await user.type(screen.getByLabelText("תשלום חודשי (₪)"), "700");
  await user.click(screen.getByRole("button", { name: "שמור שינויים" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0][0][0]).toMatchObject({ monthlyPayment: 700, rateType: "variable", importedSchedule: [{ balance: 1 }] });
});

test("a failed save is shown and can be tried again", async () => {
  const save = vi.fn(async (_: Loan[]) => {}).mockRejectedValueOnce(new Error("אין חיבור לשרת."));
  const { user } = setup([], save);
  await addLoan(user, "שלי");
  expect((await screen.findByRole("alert")).textContent).toContain("השינוי האחרון לא נשמר. אין חיבור לשרת.");
  await user.click(screen.getByRole("button", { name: "נסה לשמור שוב" }));
  await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  expect(save).toHaveBeenCalledTimes(2);
});

test("all tabs open after calculating, and a loan that never ends is reported", async () => {
  const { user } = setup([loan("רכב"), loan("רעה", { currentBalance: 100000, annualInterestRate: 12, monthlyPayment: 100 })]);
  expect(screen.getByRole("alert").textContent).toContain("רעה");
  for (const tab of ["הלוואות", "גרפים", "תוכנית פעולה", "השוואת תרחישים", "לוח בקרה"]) await user.click(screen.getByRole("button", { name: tab }));
  await user.clear(screen.getByLabelText("תשלום נוסף חודשי"));
  await user.type(screen.getByLabelText("תשלום נוסף חודשי"), "2000");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a loan name can't run code in the print window", async () => {
  const write = vi.fn();
  vi.spyOn(window, "open").mockReturnValue({ document: { write, close() {} }, focus() {}, print() {} } as never);
  const { user } = setup([loan("<img src=x onerror=alert(1)>")]);
  await user.click(screen.getByRole("button", { name: "תוכנית פעולה" }));
  await user.click(screen.getByRole("button", { name: /הדפסה/ }));
  expect(write.mock.calls[0][0]).not.toContain("<img");
});

async function openFile(user: ReturnType<typeof userEvent.setup>, content: string, name = "bank.csv") {
  await user.click(screen.getAllByRole("button", { name: "ייבוא קובץ" })[0]);
  await user.upload(document.getElementById("import-file-input") as HTMLInputElement, new File([content], name));
}
const H = "תאריך,קרן,ריבית,יתרה";
const track = (amount: number, rates: number[]) => {
  let balance = amount;
  return rates.map((rate, i) => {
    const interest = Math.round(balance * rate / 12) / 100;
    const principal = amount / rates.length;
    balance -= principal;
    return `10/${String((i % 12) + 1).padStart(2, "0")}/${2030 + Math.floor(i / 12)},${principal},${interest},${balance}`;
  }).join("\n");
};

test("importing unknown columns, matched by hand", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ mapping: {}, explanation: "" }));
  const { save, user } = setup([loan("קיימת")]);
  await user.click(screen.getByRole("button", { name: "ייבוא קובץ" }));
  await user.upload(document.getElementById("import-file-input") as HTMLInputElement, new File(["א,ב,ג,ד\nרכב,\"12,500\",5.2%,640\n"], "loans.csv"));
  await screen.findByText(/עוד לא מובנת/);
  for (const [col, field] of [["א", "name"], ["ב", "currentBalance"], ["ג", "annualInterestRate"], ["ד", "monthlyPayment"]]) {
    await user.selectOptions(screen.getByRole("combobox", { name: col }), field);
  }
  await user.click(screen.getByRole("button", { name: "המשך לבדיקה" }));
  await user.click(screen.getByRole("button", { name: /ייבא הלוואה אחת/ }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0][0].map((l) => l.name)).toEqual(["קיימת", "רכב"]);
  expect(save.mock.calls[0][0][1]).toMatchObject({ currentBalance: 12500, annualInterestRate: 5.2, monthlyPayment: 640 });
});

test("a file with two variable-rate tables saves both, with every row, without any AI", async () => {
  const fetch = vi.spyOn(globalThis, "fetch");
  const { save, user } = setup([]);
  await openFile(user, `מסלול פריים\n${H}\n${track(12000, [6, 6, 5, 5, 5, 7])}\n\nמסלול משתנה\n${H}\n${track(24000, [4, 4, 4, 3, 3, 3, 3, 3])}\n`);
  await user.click(await screen.findByRole("button", { name: "המשך לבדיקה" }));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getAllByText(/ריבית משתנה, בין/)).toHaveLength(2);
  await user.click(screen.getByRole("button", { name: /ייבא 2/ }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  const saved = save.mock.calls[0][0];
  expect(saved.map((l) => [l.name, l.importedSchedule!.length, l.useSchedule])).toEqual([["מסלול פריים", 6, true], ["מסלול משתנה", 8, true]]);
  expect(fetch).not.toHaveBeenCalled();

  // The loan's own page shows the bank's table, and a change by hand stops following it.
  await user.click(screen.getByText("מסלול פריים"));
  expect(screen.getByText(/החישובים הולכים לפיה/)).toBeTruthy();
  const payment = screen.getByDisplayValue(String(saved[0].monthlyPayment));
  await user.clear(payment);
  await user.type(payment, "5000");
  await user.click(screen.getByRole("button", { name: "שמור שינויים" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][0][0]).toMatchObject({ useSchedule: false, monthlyPayment: 5000 });
  expect(save.mock.calls[1][0][0].importedSchedule).toHaveLength(6);
});

test("nothing is imported in part until the person confirms having seen what is missing", async () => {
  const { save, user } = setup([]);
  await openFile(user, `פריים\n${H}\n${track(12000, [6, 6, 6, 6, 6, 6]).split("\n").slice(0, 4).join("\n")}\n`);
  await user.click(await screen.findByRole("button", { name: "המשך לבדיקה" }));
  expect(screen.getByText(/הטבלה נגמרת ביתרה/)).toBeTruthy();
  const button = screen.getByRole("button", { name: /ייבא הלוואה אחת/ }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  await user.click(screen.getByLabelText(/ראיתי מה לא נקרא/));
  expect(button.disabled).toBe(false);
  await user.click(button);
  await waitFor(() => expect(save).toHaveBeenCalled());
});

test("a bank's web page called xls is read, and a PDF without AI says why", async () => {
  const { user } = setup([]);
  const rows = track(12000, [6, 6, 5]).split("\n").map((r) => `<tr>${r.split(",").map((c) => `<td>${c}</td>`).join("")}</tr>`).join("");
  await openFile(user, `<html><body><div>מסלול פריים</div><table><tr>${H.split(",").map((h) => `<th>${h}</th>`).join("")}</tr>${rows}</table></body></html>`, "bank.xls");
  expect(await screen.findByText(/3 שורות/)).toBeTruthy();
  expect(screen.getByText("מסלול פריים")).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "קובץ אחר" }));
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ error: "NO_API_KEY" }));
  await user.upload(document.getElementById("import-file-input") as HTMLInputElement, new File(["%PDF"], "a.pdf"));
  expect((await screen.findByRole("alert")).textContent).toContain("עדיין לא מחוברת");
});

test("the plan is there at once, and the choices are remembered on this device", async () => {
  const { user } = setup([loan("רכב")]);
  expect(screen.getByText(/סיום:/)).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "מפולת" }));
  await user.clear(screen.getByLabelText("תשלום נוסף חודשי"));
  await user.type(screen.getByLabelText("תשלום נוסף חודשי"), "300");
  cleanup();
  setup([loan("רכב")]);
  expect((screen.getByLabelText("תשלום נוסף חודשי") as HTMLInputElement).value).toBe("300");
  expect(screen.getByRole("button", { name: "מפולת" }).getAttribute("aria-pressed")).toBe("true");
});

test("a loan in grace is part of the debt, and the plan says that it is left out", () => {
  setup([loan("רכב"), loan("לימודים", { currentBalance: 200000, status: "grace" })]);
  expect(screen.getByText(/לא נכללות בתוכנית: לימודים \(גרייס\)/)).toBeTruthy();
  expect(screen.getAllByText(/210,000/).length).toBeGreaterThan(0);
});

test("a balance typed months ago is offered an update, and changes only on a press", async () => {
  const old = new Date(); old.setDate(1); old.setMonth(old.getMonth() - 6);
  const { save, user } = setup([loan("רכב", { currentBalance: 12000, annualInterestRate: 0, monthlyPayment: 1000, balanceDate: old.toISOString().slice(0, 10) })]);
  expect(save).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "עדכן לפי התשלומים" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect([5000, 6000]).toContain(save.mock.calls[0][0][0].currentBalance);
  expect(screen.queryByRole("button", { name: "עדכן לפי התשלומים" })).toBeNull();
});

test("a number that can't be saved is refused in the dialog, with the reason", async () => {
  const { save, user } = setup([loan("רכב")]);
  await user.click(screen.getByRole("button", { name: "הלוואות" }));
  await user.click(screen.getByText("רכב"));
  const dialog = screen.getByRole("dialog");
  const payment = within(dialog).getByLabelText("תשלום חודשי (₪)");
  await user.clear(payment);
  await user.type(payment, "-500");
  await user.click(within(dialog).getByRole("button", { name: "שמור שינויים" }));
  expect(within(dialog).getByRole("alert").textContent).toContain("התשלום החודשי");
  expect(save).not.toHaveBeenCalled();
});

test("a dialog takes the keyboard, asks before losing changes, and gives the focus back", async () => {
  const { user } = setup([loan("רכב")]);
  const opener = screen.getByRole("button", { name: "הלוואה חדשה" });
  await user.click(opener);
  expect(document.activeElement).toBe(screen.getByRole("dialog"));
  await user.type(screen.getByLabelText("שם ההלוואה"), "א");
  const ask = vi.spyOn(window, "confirm").mockReturnValue(false);
  await user.keyboard("{Escape}");
  expect(ask).toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeTruthy();
  ask.mockReturnValue(true);
  await user.click(screen.getByRole("button", { name: "סגור" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(opener);
});

test("a change made elsewhere is not overwritten", async () => {
  const save = vi.fn(async (_: Loan[]) => { throw new ApiError("ההלוואות השתנו בינתיים", 409); });
  const { user } = setup([], save as never);
  await addLoan(user, "שלי");
  expect((await screen.findByRole("alert")).textContent).toContain("כדי לא למחוק");
  expect(screen.getByRole("button", { name: "טען את הנתונים העדכניים" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "נסה לשמור שוב" })).toBeNull();
});

test("next month's file updates the loan that is already here", async () => {
  const { save, user } = setup([loan("רכב", { notes: "שלי" }), loan("אחרת")]);
  await openFile(user, `רכב\n${H}\n${track(12000, [6, 6, 5, 5, 5, 7])}\n`);
  await user.click(await screen.findByRole("button", { name: "המשך לבדיקה" }));
  expect((screen.getByLabelText("מה לעשות עם רכב") as HTMLSelectElement).value).toBe("רכב");
  await user.click(screen.getByRole("button", { name: /ייבא הלוואה אחת/ }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  const saved = save.mock.calls[0][0];
  expect(saved.map((l) => l.id)).toEqual(["רכב", "אחרת"]);
  expect(saved[0]).toMatchObject({ useSchedule: true, currentBalance: 12000, notes: "שלי" });
});

test("a new balance after an extra payment keeps the bank's changing rates", async () => {
  const { save, user } = setup([]);
  await openFile(user, `פריים\n${H}\n${track(12000, [6, 6, 5, 5, 5, 7])}\n`);
  await user.click(await screen.findByRole("button", { name: "המשך לבדיקה" }));
  await user.click(screen.getByRole("button", { name: /ייבא הלוואה אחת/ }));
  await user.click(screen.getByRole("button", { name: /עריכה של פריים/ }));
  const balance = screen.getByLabelText("יתרה נוכחית (₪)");
  await user.clear(balance);
  await user.type(balance, "7000");
  await user.click(screen.getByRole("button", { name: "שמור שינויים" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][0][0]).toMatchObject({ useSchedule: true, currentBalance: 7000, ownBalance: 7000 });
});

test("an emptied field is not saved as zero", async () => {
  const { save, user } = setup([loan("רכב")]);
  await user.click(screen.getByRole("button", { name: "הלוואות" }));
  await user.click(screen.getByText("רכב"));
  const dialog = screen.getByRole("dialog");
  await user.clear(within(dialog).getByLabelText("יתרה (₪)"));
  await user.click(within(dialog).getByRole("button", { name: "שמור שינויים" }));
  expect(within(dialog).getByRole("alert").textContent).toContain("היתרה");
  expect(save).not.toHaveBeenCalled();
});

test("a second file without a title is a new loan, and a missing rate has to be typed", async () => {
  const { save, user } = setup([loan("הלוואה מיובאת")]);
  await openFile(user, `${H}\n${track(12000, [6, 6, 5, 5, 5, 7])}\n`);
  await user.click(await screen.findByRole("button", { name: "המשך לבדיקה" }));
  await user.click(screen.getByRole("button", { name: /ייבא הלוואה אחת/ }));
  await waitFor(() => expect(save.mock.calls[0][0]).toHaveLength(2));
  await openFile(user, "הלוואה,יתרה,ריבית,תשלום חודשי\nרכב,40000,פריים + 1.5%,900\nאחרת,1000,5%,50\n");
  await user.click(await screen.findByRole("button", { name: "המשך לבדיקה" }));
  const button = screen.getByRole("button", { name: "ייבא 2 הלוואות" }) as HTMLButtonElement;
  expect(screen.getByRole("alert").textContent).toContain("רכב: ריבית שנתית");
  expect(button.disabled).toBe(true);
  await user.type(screen.getAllByLabelText(/ריבית שנתית/)[0], "7.5");
  expect(button.disabled).toBe(false);
  await user.click(button);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(save.mock.calls[1][0][2]).toMatchObject({ name: "רכב", annualInterestRate: 7.5 });
});

test("one-time payment and assumptions: off until filled in, always shown, kept on the device", async () => {
  const { user } = setup([loan("a", { rateType: "prime" }), loan("b", { currentBalance: 60000 })]);
  expect(screen.queryByText(/התוכנית כוללת/)).toBeNull();
  await user.type(screen.getByLabelText("תשלום חד פעמי (₪)"), "5000");
  expect(screen.getByText(/צריך לבחור מתי הוא מגיע/)).toBeTruthy();
  const soon = new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10);
  await user.type(screen.getByLabelText("מתי הוא מגיע"), soon);
  await user.type(screen.getByLabelText("שינוי בריבית הפריים (%)"), "-1");
  await user.type(screen.getByLabelText("עליית המדד בשנה (%)"), "3");
  await waitFor(() => expect(screen.getByText(/התוכנית כוללת/).textContent).toMatch(/5,000.*ירידה של 1% בפריים ועלייה של 3% בשנה במדד/));
  expect(screen.getByText(/השינוי בפריים מחושב ב: a\./)).toBeTruthy();
  expect(screen.getByText(/אף הלוואה לא מסומנת כצמודה למדד/)).toBeTruthy();
  expect(JSON.parse(localStorage.getItem("test")!).extras).toMatchObject({ onceAmount: "5000", onceDate: soon, prime: "-1", index: "3" });
  cleanup();
  const again = setup([loan("a")]);
  expect(await screen.findByText(/התוכנית כוללת/)).toBeTruthy();
  await again.user.click(screen.getByRole("button", { name: "בטל" }));
  expect(screen.queryByText(/התוכנית כוללת/)).toBeNull();
});

test("a loan in grace joins the plan once its end is filled in, and fees are saved with the loan", async () => {
  const { save, user } = setup([loan("a"), loan("לימודים", { status: "grace" })]);
  expect(screen.getByText(/לא נכללות בתוכנית: לימודים/).textContent).toContain("מתי מתחיל התשלום המלא");
  await user.click(screen.getByRole("button", { name: "הלוואות" }));
  await user.click(screen.getByRole("button", { name: "עריכה של לימודים" }));
  await user.type(screen.getByLabelText("התשלום המלא הראשון אחרי הגרייס"), "2090-01-10");
  await user.selectOptions(screen.getByLabelText("מה משלמים בגרייס"), "nothing");
  await user.type(screen.getByLabelText("עמלה קבועה לכל פירעון מוקדם (₪)"), "60");
  await user.type(screen.getByLabelText("הסכום הקטן ביותר לפירעון (% מהיתרה)"), "10");
  await user.click(screen.getByRole("button", { name: "שמור שינויים" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  const saved = save.mock.calls[0][0].find((l) => l.name === "לימודים")!;
  expect(saved).toMatchObject({ status: "grace", graceEnd: "2090-01-10", gracePays: "nothing", prepayFee: 60, prepayMinPercent: 10, currentBalance: 10000 });
  expect(saved.prepayPercent).toBeUndefined();
  expect(screen.queryByText(/לא נכללות בתוכנית/)).toBeNull();
  // Back to active: the grace period is gone and the fee stays.
  await user.click(screen.getByText("לימודים"));
  await user.selectOptions(screen.getByLabelText("סטטוס"), "active");
  await user.click(screen.getByRole("button", { name: "שמור שינויים" }));
  await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  const now = save.mock.calls[1][0].find((l) => l.name === "לימודים")!;
  expect(now).toMatchObject({ status: "active", prepayFee: 60 });
  expect(now.graceEnd).toBeUndefined();
});

test("the plan leaves a loan alone when its fee is higher than what is saved, and says so", async () => {
  const { user } = setup([loan("a", { prepayPercent: 30 })]);
  await user.clear(screen.getByLabelText("תשלום נוסף חודשי"));
  await user.type(screen.getByLabelText("תשלום נוסף חודשי"), "300");
  await waitFor(() => expect(screen.getByText(/לא משתלם לפרוע מוקדם את a/).textContent).toContain("הכסף הנוסף נשאר אצלך"));
});
