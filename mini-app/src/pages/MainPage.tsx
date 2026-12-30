/** Single-page shell: header, total card, sub-tabs, active tab body, settings modal. */

import { useState } from "react";
import { deleteExpense, updateExpense } from "../api/expenses";
import type { UpdateExpenseRequest } from "../api/types";
import { CurrencyProvider } from "../context/CurrencyContext";
import { useUser } from "../context/UserContext";
import { addMonths, daysInMonth as daysInMonthOf, monthStart, parseYmd } from "../utils/dates";
import { useMainData } from "../hooks/useMainData";
import { NewHeader } from "../components/layout/NewHeader";
import { SubTabBar } from "../components/layout/SubTabBar";
import type { SubTab } from "../components/layout/SubTabBar";
import { TotalCard } from "../components/dashboard/TotalCard";
import { SettingsModal } from "../components/settings/SettingsModal";
import { OverviewTab } from "../components/tabs/OverviewTab";
import { TrendsTab } from "../components/tabs/TrendsTab";
import { BudgetTab } from "../components/tabs/BudgetTab";
import { TripsTab } from "../components/trips/TripsTab";
import type { CategoryFilter } from "../components/overview/CategoryBudgetList";
import { SkeletonBlock, SkeletonLine } from "../components/shared/Skeleton";

function TotalCardSkeleton() {
  return <SkeletonBlock height={140} className="rounded-xl mb-3" />;
}

function OverviewSkeleton() {
  return (
    <>
      <div className="card">
        <SkeletonLine height={12} width="40%" className="mb-3" />
        <SkeletonBlock height={120} />
      </div>
      <div className="card">
        <SkeletonLine height={12} width="50%" className="mb-3" />
        <SkeletonBlock height={80} />
      </div>
      <div className="card">
        <SkeletonLine height={12} width="35%" className="mb-3" />
        {[1, 2, 3].map((i) => (
          <div key={i} className="flex items-center gap-3 py-2">
            <SkeletonBlock height={32} className="rounded-lg" />
            <div className="flex-1">
              <SkeletonLine height={12} width="60%" />
            </div>
            <SkeletonLine height={12} width="60px" />
          </div>
        ))}
      </div>
    </>
  );
}

function TrendsSkeleton() {
  return (
    <div className="card">
      <SkeletonLine height={12} width="40%" className="mb-3" />
      {[1, 2, 3, 4].map((i) => (
        <SkeletonBlock key={i} height={40} className="rounded-lg mb-2" />
      ))}
    </div>
  );
}

function BudgetSkeleton() {
  return (
    <>
      <SkeletonBlock height={180} className="rounded-xl mb-3" />
      <SkeletonBlock height={220} className="rounded-xl mb-3" />
      <div className="card">
        <SkeletonLine height={12} width="40%" className="mb-3" />
        {[1, 2, 3].map((i) => (
          <SkeletonBlock key={i} height={48} className="rounded-lg mb-2" />
        ))}
      </div>
    </>
  );
}

export function MainPage() {
  const { user, today } = useUser();
  const [monthOffset, setMonthOffset] = useState(0);
  const {
    summary,
    budgets,
    expenses,
    recurring,
    trips,
    isLoading,
    error,
    refetch,
  } = useMainData(monthOffset);

  const [activeTab, setActiveTab] = useState<SubTab>("overview");
  const activeTrip = (trips?.trips ?? []).find((t) => t.is_active) ?? null;
  const tripNames = Object.fromEntries((trips?.trips ?? []).map((t) => [t.id, t.name]));
  const [showSettings, setShowSettings] = useState(false);
  const [filterDay, setFilterDay] = useState<string | null>(null);
  const [filterCategory, setFilterCategory] = useState<CategoryFilter | null>(null);
  const [hideRecurring, setHideRecurring] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  async function handleDeleteExpense(id: string) {
    await deleteExpense(id);
    await refetch();
  }

  async function handleEditExpense(id: string, data: UpdateExpenseRequest) {
    await updateExpense(id, data);
    await refetch();
  }

  function handleMonthChange(next: number) {
    if (next === monthOffset) return;
    setMonthOffset(next);
    setFilterDay(null);
    setFilterCategory(null);
  }

  function handleHideRecurringChange(hide: boolean) {
    setHideRecurring(hide);
    // The selected category may have only recurring expenses, i.e. no row to deselect.
    setFilterCategory(null);
  }

  async function handleRefresh() {
    setIsRefreshing(true);
    try {
      await refetch();
    } finally {
      setIsRefreshing(false);
    }
  }

  const baseCurrency = summary?.base_currency ?? user?.base_currency ?? "USD";
  const defaultCurrency =
    summary?.default_currency ?? user?.default_currency ?? baseCurrency;
  const rate = summary?.default_currency_rate ?? 1;

  // Month/day come from the user's timezone ("today" from context), not the device clock.
  const viewedFirst = parseYmd(addMonths(monthStart(today), monthOffset));
  const viewedYear = viewedFirst.year;
  const viewedMonthIndex = viewedFirst.month - 1; // 0-based, as the tabs expect
  const daysInMonth = daysInMonthOf(viewedYear, viewedFirst.month);
  const dayOfMonth = parseYmd(today).day;

  const budgetTotal = (budgets?.budgets ?? []).reduce((s, b) => s + b.budget, 0);
  // Prefer the pace block's default-currency budget total: it is derived as
  // budget_total − recurring_total_default (historical FX), so the Budget-used
  // header reconciles with the recurring line. Fall back to a live conversion.
  const budgetTotalDefault = summary?.spending_pace?.budget_total_default;
  const budgetUsedPercent =
    budgetTotal > 0 && summary ? (summary.total_base / budgetTotal) * 100 : undefined;
  const dayToDayBudget = summary?.spending_pace?.discretionary_budget;
  const dayToDayBudgetDefault = summary?.spending_pace?.discretionary_budget_default;
  const dayToDayBudgetUsedPercent =
    summary?.spending_pace && dayToDayBudget && dayToDayBudget > 0
      ? (summary.spending_pace.discretionary_spent / dayToDayBudget) * 100
      : undefined;

  return (
    <CurrencyProvider
      baseCurrency={baseCurrency}
      defaultCurrency={defaultCurrency}
      rate={rate}
    >
      <div
        className="page-content"
        style={{ backgroundColor: "var(--app-bg)", color: "var(--app-text-primary)" }}
      >
        <NewHeader
          dayOfMonth={dayOfMonth}
          daysInMonth={daysInMonth}
          monthOffset={monthOffset}
          onMonthOffsetChange={handleMonthChange}
          onOpenSettings={() => setShowSettings(true)}
          onRefresh={() => void handleRefresh()}
          isRefreshing={isRefreshing || (isLoading && summary !== null)}
        />

        {error && !summary ? (
          <div className="card text-center py-8">
            <p className="text-2xl mb-2">⚠️</p>
            <p className="text-sm mb-3" style={{ color: "var(--app-text-secondary)" }}>
              {error}
            </p>
            <button
              type="button"
              onClick={() => void refetch()}
              className="px-4 py-2 rounded-full text-sm font-semibold"
              style={{
                background: "var(--app-accent)",
                color: "#fff",
                border: "none",
              }}
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            {error && (
              <p className="text-xs text-center mb-2" style={{ color: "var(--app-text-secondary)" }}>
                ⚠️ Could not refresh, showing saved data
              </p>
            )}
            {summary ? (
              <TotalCard
                total={summary.total_base}
                totalDefault={summary.total_default}
                transactionCount={summary.transaction_count}
                dailyAverage={summary.daily_average}
                dailyAverageDefault={summary.daily_average_default}
                dayToDayBudgetUsedPercent={dayToDayBudgetUsedPercent}
                dayToDayBudgetTotal={dayToDayBudget}
                dayToDayBudgetTotalDefault={dayToDayBudgetDefault}
                budgetUsedPercent={budgetUsedPercent}
                budgetTotal={budgetTotal}
                budgetTotalDefault={budgetTotalDefault}
                comparison={summary.comparison}
                previousDateRange={summary.previous_date_range}
                dateRange={summary.date_range}
              />
            ) : (
              <TotalCardSkeleton />
            )}

            <SubTabBar active={activeTab} onChange={setActiveTab} />

            <div key={activeTab} className="subtab-enter">
              {activeTab === "overview" &&
                (isLoading && !summary ? (
                  <OverviewSkeleton />
                ) : (
                  <OverviewTab
                    summary={summary}
                    budgets={budgets}
                    expenses={expenses}
                    activeTrip={activeTrip}
                    onOpenTrips={() => setActiveTab("trips")}
                    tripNames={tripNames}
                    referenceYear={viewedYear}
                    referenceMonth={viewedMonthIndex}
                    filterDay={filterDay}
                    filterCategory={filterCategory}
                    hideRecurring={hideRecurring}
                    onHideRecurringChange={handleHideRecurringChange}
                    onSelectDay={setFilterDay}
                    onSelectCategory={setFilterCategory}
                    onDeleteExpense={handleDeleteExpense}
                    onEditExpense={handleEditExpense}
                  />
                ))}

              {activeTab === "trends" &&
                (isLoading && !summary ? <TrendsSkeleton /> : <TrendsTab summary={summary} />)}

              {activeTab === "budget" &&
                (isLoading && !budgets ? (
                  <BudgetSkeleton />
                ) : (
                  <BudgetTab budgets={budgets} recurring={recurring} refetch={refetch} />
                ))}

              {activeTab === "trips" &&
                (isLoading && !trips ? (
                  <SkeletonBlock height={120} className="rounded-xl" />
                ) : (
                  <TripsTab
                    trips={trips}
                    refetch={refetch}
                    onDeleteExpense={handleDeleteExpense}
                    onEditExpense={handleEditExpense}
                  />
                ))}
            </div>
          </>
        )}
      </div>

      <SettingsModal open={showSettings} onClose={() => setShowSettings(false)} />
    </CurrencyProvider>
  );
}
