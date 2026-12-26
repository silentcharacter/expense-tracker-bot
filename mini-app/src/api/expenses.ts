import { api } from "./client";
import type { DeleteExpenseResponse, Expense, ExpensesResponse, UpdateExpenseRequest } from "./types";

export interface FetchExpensesParams {
  since?: string;
  until?: string;
  category?: string;
  /** A trip id keeps only that trip; "none" keeps only regular (home) expenses. */
  trip_id?: string;
  limit?: number;
  offset?: number;
}

export function fetchExpenses(params: FetchExpensesParams = {}): Promise<ExpensesResponse> {
  const query: Record<string, string> = {};
  if (params.since) query.since = params.since;
  if (params.until) query.until = params.until;
  if (params.category) query.category = params.category;
  if (params.trip_id) query.trip_id = params.trip_id;
  if (params.limit !== undefined) query.limit = String(params.limit);
  if (params.offset !== undefined) query.offset = String(params.offset);
  return api.get<ExpensesResponse>("/expenses", query);
}

/** Server-side maximum for `limit`. */
const PAGE_SIZE = 200;

/** Fetch every matching expense, page by page (sequential: the backend 503s on bursts). */
export async function fetchAllExpenses(
  params: Omit<FetchExpensesParams, "limit" | "offset"> = {},
): Promise<ExpensesResponse> {
  const first = await fetchExpenses({ ...params, limit: PAGE_SIZE });
  const expenses = [...first.expenses];
  while (expenses.length < first.total) {
    const page = await fetchExpenses({ ...params, limit: PAGE_SIZE, offset: expenses.length });
    if (page.expenses.length === 0) break;
    expenses.push(...page.expenses);
  }
  return { ...first, expenses };
}

export function deleteExpense(id: string): Promise<DeleteExpenseResponse> {
  return api.delete<DeleteExpenseResponse>(`/expenses/${id}`);
}

export function updateExpense(id: string, data: UpdateExpenseRequest): Promise<Expense> {
  return api.patch<Expense>(`/expenses/${id}`, data);
}
