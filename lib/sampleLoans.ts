import type { Loan } from "@/types";

/** Example shown on request only. Never saved. */
export const SAMPLE_LOANS: Loan[] = [
  {
    id: "sample-1",
    name: "משכנתא",
    originalAmount: 800000,
    currentBalance: 650000,
    annualInterestRate: 3.5,
    monthlyPayment: 4200,
    status: "active",
    priority: 1,
    startDate: "2020-01-01",
    notes: "",
  },
  {
    id: "sample-2",
    name: "הלוואת רכב",
    originalAmount: 120000,
    currentBalance: 68000,
    annualInterestRate: 6.2,
    monthlyPayment: 2100,
    status: "active",
    priority: 2,
    startDate: "2022-06-01",
    notes: "",
  },
  {
    id: "sample-3",
    name: "הלוואה צרכנית",
    originalAmount: 40000,
    currentBalance: 22000,
    annualInterestRate: 9.8,
    monthlyPayment: 900,
    status: "active",
    priority: 3,
    startDate: "2023-03-01",
    notes: "",
  },
];
