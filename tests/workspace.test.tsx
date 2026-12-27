// @vitest-environment jsdom
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { LoanWorkspace } from "@/components/LoanWorkspace";
import type { Loan } from "@/types";

beforeAll(() => {
  // jsdom has no layout, and the charts ask for their size.
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as never;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const loan = (name: string, extra: Partial<Loan> = {}): Loan => ({
  id: name, name, originalAmount: 12000, currentBalance: 10000, annualInterestRate: 6, monthlyPayment: 500,
  status: "active", priority: 0, startDate: "2025-01-01", ...extra,
});
const setup = (initialLoans: Loan[], save = vi.fn(async (_: Loan[]) => {})) => {
  render(<LoanWorkspace initialLoans={initialLoans} subtitle="x" exportName="x" save={save} />);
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
  await user.click(screen.getByRole("button", { name: "חשב תוכנית" }));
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
  await user.click(screen.getByRole("button", { name: "חשב תוכנית" }));
  expect(screen.getByRole("alert").textContent).toContain("רעה");
  for (const tab of ["הלוואות", "גרפים", "תוכנית פעולה", "השוואת תרחישים", "לוח בקרה"]) await user.click(screen.getByRole("button", { name: tab }));
  await user.clear(screen.getByLabelText("תשלום נוסף חודשי"));
  await user.type(screen.getByLabelText("תשלום נוסף חודשי"), "2000");
  await user.click(screen.getByRole("button", { name: "חשב תוכנית" }));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("a loan name can't run code in the print window", async () => {
  const write = vi.fn();
  vi.spyOn(window, "open").mockReturnValue({ document: { write, close() {} }, focus() {}, print() {} } as never);
  const { user } = setup([loan("<img src=x onerror=alert(1)>")]);
  await user.click(screen.getByRole("button", { name: "חשב תוכנית" }));
  await user.click(screen.getByRole("button", { name: "תוכנית פעולה" }));
  await user.click(screen.getByRole("button", { name: /הדפסה/ }));
  expect(write.mock.calls[0][0]).not.toContain("<img");
});

test("importing a csv file by hand-matched columns", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ mapping: {}, explanation: "" }));
  const { save, user } = setup([loan("קיימת")]);
  await user.click(screen.getByRole("button", { name: "ייבוא קובץ" }));
  const file = new File(["שם,יתרה,ריבית,תשלום\nרכב,\"12,500\",5.2%,640\n"], "loans.csv", { type: "text/csv" });
  await user.upload(document.getElementById("import-file-input") as HTMLInputElement, file);
  await screen.findByText("עמודה בקובץ");
  for (const [col, field] of [["שם", "name"], ["יתרה", "currentBalance"], ["ריבית", "annualInterestRate"], ["תשלום", "monthlyPayment"]]) {
    const row = screen.getByText(col, { selector: "td" }).closest("tr")!;
    await user.selectOptions(within(row).getByRole("combobox"), field);
  }
  await user.click(screen.getByRole("button", { name: "אשר מיפוי" }));
  await user.click(screen.getByRole("button", { name: "ייבא הלוואות" }));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0][0].map((l) => l.name)).toEqual(["קיימת", "רכב"]);
  expect(save.mock.calls[0][0][1]).toMatchObject({ currentBalance: 12500, annualInterestRate: 5.2, monthlyPayment: 640 });
});
