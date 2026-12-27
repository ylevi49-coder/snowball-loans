export type LoanStatus = "active" | "paid" | "frozen" | "grace";
export type PayoffStrategy = "snowball" | "avalanche" | "manual";
export type RateType = "fixed" | "variable" | "prime" | "cpi";

export interface Loan {
  id: string;
  name: string;
  originalAmount: number;
  currentBalance: number;
  annualInterestRate: number;
  monthlyPayment: number;
  status: LoanStatus;
  priority: number;
  startDate: string;
  notes?: string;
  rateType?: RateType;
  rateMin?: number;
  rateMax?: number;
  rateAvg?: number;
  /** The bank's payment table. Dates are YYYY-MM-DD and balance is after the payment. */
  importedSchedule?: ImportedPaymentRow[];
  /** true: the plan follows the table. false: the person changed the loan by hand since. */
  useSchedule?: boolean;
  /** The day on which the balance was right, for a balance that a person typed. YYYY-MM-DD. */
  balanceDate?: string;
  /** With a bank table: the real balance on balanceDate, after extra payments the table doesn't know. */
  ownBalance?: number;
  /** In a grace period: the day of the first full payment after it. With it the loan is part of the plan. */
  graceEnd?: string;
  /** What is paid until then: only the interest, or nothing, and then the interest joins the debt. */
  gracePays?: "interest" | "nothing";
  /** Early payments: a fee in shekels for each one, a fee in percent of its amount, and the smallest one allowed in percent of the balance. */
  prepayFee?: number;
  prepayPercent?: number;
  prepayMinPercent?: number;
}

/** What the person assumes about the future. Nothing changes when a field is empty. */
export interface Assumptions {
  /** How many percent the prime rate goes up from now, or down below 0. */
  primeChange?: number;
  /** Yearly change of the index in percent. */
  indexYearly?: number;
}

/** Money that comes once, in the given month (YYYY-MM). */
export interface OneTime { amount: number; month: string }

export interface ImportedPaymentRow {
  date?: string;
  payment?: number;
  principal?: number;
  interest?: number;
  balance?: number;
  annualRate?: number;
}

export interface LoanSimResult {
  loanId: string;
  loanName: string;
  paidOffMonth: number;
  totalInterest: number;
  /** Linkage to an index, insurance and fees that the bank's table has besides the interest. */
  totalOther: number;
  totalPaid: number;
  monthlyRows: SimMonthRow[];
}

export interface SimMonthRow {
  month: number;
  date: string;
  payment: number;
  principal: number;
  interest: number;
  other: number;
  balance: number;
  isExtra: boolean;
  /** Fee for an early payment this month. Part of other. */
  fee?: number;
}

export interface PayoffPlan {
  strategy: PayoffStrategy | "baseline";
  loanResults: LoanSimResult[];
  monthlyActions: MonthlyAction[];
  /** Names of loans that never end at these payments. When not empty, the totals are not a full plan. */
  unpaidLoans: string[];
  totalInterest: number;
  totalOther: number;
  totalMonths: number;
  totalPaid: number;
  payoffDate: string;
  /** All fees for early payments. They are part of totalOther. */
  totalFees: number;
  /** Of the one-time payment, what no loan took. */
  oneTimeLeft: number;
}

export interface MonthlyAction {
  month: number;
  date: string;
  actions: ActionItem[];
  totalPayment: number;
  freedAmount: number;
  /** Money kept aside at the end of the month, until it is enough for the smallest early payment. */
  kept: number;
  activeLoans: string[];
}

export interface ActionItem {
  loanId: string;
  loanName: string;
  payment: number;
  principal: number;
  interest: number;
  other: number;
  balance: number;
  isExtra: boolean;
  /** Fee for an early payment this month. Part of other. */
  fee?: number;
  note?: string;
}
