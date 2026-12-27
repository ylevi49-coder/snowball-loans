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
  totalPaid: number;
  monthlyRows: SimMonthRow[];
}

export interface SimMonthRow {
  month: number;
  date: string;
  payment: number;
  principal: number;
  interest: number;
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
  balance: number;
  isExtra: boolean;
  note?: string;
}
