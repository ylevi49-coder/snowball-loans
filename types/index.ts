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
}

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
}

export interface MonthlyAction {
  month: number;
  date: string;
  actions: ActionItem[];
  totalPayment: number;
  freedAmount: number;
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
  note?: string;
}
