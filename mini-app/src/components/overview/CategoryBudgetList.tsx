/** Category breakdown with budgets and expandable subcategories.
 *
 * Modes:
 * - Month mode (filterDay=null): shows spent vs budget, progress bar relative to budget.
 * - Day mode (filterDay set): shows per-day totals, progress bar relative to day total.
 * - Amounts only (amountsOnly): totals of `expenses` for the day or month, no
 *   percentages or budgets, progress bar relative to the largest category.
 *
 * Two click zones per row: the arrow toggles subcategory expansion, the row
 * body toggles the transaction filter. Subcategory click overrides parent.
 */

import { useMemo, useState } from "react";
import type { BudgetEntry, Expense, SubcategoryBudgetEntry } from "../../api/types";
import { useCurrency } from "../../context/CurrencyContext";
import { useTelegram } from "../../hooks/useTelegram";
import { getCategoryColor, getCategoryEmoji, getCategoryLabel } from "../../utils/categories";

export interface CategoryFilter {
  category: string;
  subcategory?: string;
}

interface CategoryBudgetListProps {
  budgets: BudgetEntry[];
  expenses: Expense[];
  filterDay: string | null;
  selected: CategoryFilter | null;
  onSelect: (filter: CategoryFilter | null) => void;
  /** Sum `expenses` (e.g. a filtered list) and ignore budgets and percentages. */
  amountsOnly?: boolean;
}

interface ExpenseTotals {
  /** base-currency totals per category slug. */
  byCategory: Map<string, number>;
  /** default-currency totals per category slug. */
  byCategoryDefault: Map<string, number>;
  /** base-currency totals per `${category}/${subcategory}` slug. */
  bySub: Map<string, number>;
  /** default-currency totals per `${category}/${subcategory}` slug. */
  bySubDefault: Map<string, number>;
  /** overall total (base currency). */
  total: number;
  /** overall total (default currency). */
  totalDefault: number;
}

/** Sum expenses per category/subcategory; `day=null` takes the whole list. */
function computeTotals(
  expenses: Expense[],
  day: string | null,
  defaultCurrency: string,
): ExpenseTotals {
  const byCategory = new Map<string, number>();
  const byCategoryDefault = new Map<string, number>();
  const bySub = new Map<string, number>();
  const bySubDefault = new Map<string, number>();
  let total = 0;
  let totalDefault = 0;
  const defaultUpper = defaultCurrency.toUpperCase();
  for (const e of expenses) {
    if (day && e.timestamp.slice(0, 10) !== day) continue;
    // Preserve historical amount_local for rows already logged in the default
    // currency (no conversion); otherwise use the converted amount_default.
    const dflt = e.local_currency.toUpperCase() === defaultUpper ? e.amount_local : e.amount_default;
    byCategory.set(e.category, (byCategory.get(e.category) ?? 0) + e.amount_base);
    byCategoryDefault.set(e.category, (byCategoryDefault.get(e.category) ?? 0) + dflt);
    const subKey = `${e.category}/${e.subcategory}`;
    bySub.set(subKey, (bySub.get(subKey) ?? 0) + e.amount_base);
    bySubDefault.set(subKey, (bySubDefault.get(subKey) ?? 0) + dflt);
    total += e.amount_base;
    totalDefault += dflt;
  }
  return { byCategory, byCategoryDefault, bySub, bySubDefault, total, totalDefault };
}

function formatDayHeader(iso: string): string {
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function CategoryBudgetList({
  budgets,
  expenses,
  filterDay,
  selected,
  onSelect,
  amountsOnly = false,
}: CategoryBudgetListProps) {
  const { format, formatLive, displayMode, defaultCurrency } = useCurrency();
  const { hapticFeedback } = useTelegram();
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const totals = useMemo(
    () => computeTotals(expenses, filterDay, defaultCurrency),
    [expenses, filterDay, defaultCurrency],
  );

  const isDay = filterDay !== null;
  // Plain month mode shows the server's budget figures; the rest sums `expenses`.
  const fromExpenses = isDay || amountsOnly;
  const largest = Math.max(1, ...totals.byCategory.values());

  const getVisibleSubs = (cat: BudgetEntry) =>
    cat.subcategories.filter((sub) =>
      fromExpenses
        ? (totals.bySub.get(`${cat.category}/${sub.slug}`) ?? 0) > 0
        : sub.spent > 0,
    );

  const expandable = useMemo(
    () => budgets.filter((b) => getVisibleSubs(b).length > 0).map((b) => b.category),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [budgets, fromExpenses, totals],
  );
  const allExpanded = expandable.length > 0 && expandable.every((c) => expanded.has(c));

  function toggleAll() {
    hapticFeedback?.selectionChanged();
    setExpanded(allExpanded ? new Set() : new Set(expandable));
  }

  function toggleExpand(catSlug: string) {
    hapticFeedback?.selectionChanged();
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(catSlug)) next.delete(catSlug);
      else next.add(catSlug);
      return next;
    });
  }

  function selectCategory(catSlug: string) {
    hapticFeedback?.selectionChanged();
    if (selected?.category === catSlug && !selected.subcategory) {
      onSelect(null);
    } else {
      onSelect({ category: catSlug });
    }
  }

  function selectSub(catSlug: string, subSlug: string) {
    hapticFeedback?.selectionChanged();
    if (selected?.category === catSlug && selected.subcategory === subSlug) {
      onSelect(null);
    } else {
      onSelect({ category: catSlug, subcategory: subSlug });
    }
  }

  // Sort by spent desc: by the same figure the rows show.
  const sorted = useMemo(() => {
    if (!fromExpenses) return [...budgets].sort((a, b) => b.spent - a.spent);
    return [...budgets].sort(
      (a, b) => (totals.byCategory.get(b.category) ?? 0) - (totals.byCategory.get(a.category) ?? 0),
    );
  }, [budgets, totals, fromExpenses]);

  const visible = fromExpenses
    ? sorted.filter((b) => (totals.byCategory.get(b.category) ?? 0) > 0)
    : sorted.filter((b) => b.spent > 0);

  return (
    <div className="card">
      {/* Header */}
      <div className="flex items-center justify-between mb-3">
        <p className="text-sm font-semibold" style={{ color: "var(--app-text-primary)" }}>
          {isDay ? `Spending · ${formatDayHeader(filterDay!)}` : "By Category"}
        </p>
        <div className="flex items-center gap-2">
          {fromExpenses && (
            <span className="amount text-sm font-medium" style={{ color: "var(--app-text-primary)" }}>
              {format({ base: totals.total, default: totals.totalDefault }, 0)}
            </span>
          )}
          {expandable.length > 0 && (
            <button
              type="button"
              onClick={toggleAll}
              className="text-[11px] px-2 py-0.5 rounded-full"
              style={{
                backgroundColor: "var(--app-secondary-bg)",
                color: "var(--app-text-secondary)",
                border: "none",
              }}
            >
              {allExpanded ? "Collapse" : "Expand"}
            </button>
          )}
        </div>
      </div>

      {visible.length === 0 && (
        <p className="text-sm text-center py-4" style={{ color: "var(--app-text-secondary)" }}>
          {isDay ? "No spending this day" : "No spending this period"}
        </p>
      )}

      {/* Rows */}
      <div className="flex flex-col">
        {visible.map((cat) => {
          const visibleSubs = getVisibleSubs(cat);
          const hasSubs = visibleSubs.length > 0;
          const isExpanded = expanded.has(cat.category);
          const isSelected = selected?.category === cat.category && !selected.subcategory;

          const summed = totals.byCategory.get(cat.category) ?? 0;
          const summedDefault = totals.byCategoryDefault.get(cat.category) ?? 0;
          const denom = amountsOnly ? largest : Math.max(1, totals.total);
          const pct = fromExpenses ? (summed / denom) * 100 : cat.percentage;
          const barPct = Math.min(100, pct);
          const isHot = !fromExpenses && cat.budget > 0 && pct > 90;

          return (
            <div key={cat.category}>
              <div
                className="flex items-center gap-2 py-2 px-1 rounded-lg"
                style={{
                  backgroundColor: isSelected ? "var(--app-card-alt-bg)" : "transparent",
                }}
              >
                {/* Expand arrow (click zone 1) */}
                <button
                  type="button"
                  onClick={() => hasSubs && toggleExpand(cat.category)}
                  aria-label={hasSubs ? (isExpanded ? "Collapse" : "Expand") : ""}
                  className="w-5 h-5 flex items-center justify-center flex-shrink-0"
                  style={{
                    color: "var(--app-text-secondary)",
                    border: "none",
                    background: "transparent",
                    cursor: hasSubs ? "pointer" : "default",
                    visibility: hasSubs ? "visible" : "hidden",
                    transform: isExpanded ? "rotate(90deg)" : "none",
                    transition: "transform 120ms ease",
                    fontSize: 10,
                  }}
                >
                  ▶
                </button>

                {/* Row body (click zone 2) */}
                <button
                  type="button"
                  onClick={() => selectCategory(cat.category)}
                  className="flex-1 flex items-center gap-2 min-w-0 text-left"
                  style={{ border: "none", background: "transparent", cursor: "pointer" }}
                >
                  <span className="text-lg flex-shrink-0">
                    {getCategoryEmoji(cat.category)}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-sm truncate" style={{ color: "var(--app-text-primary)" }}>
                        {getCategoryLabel(cat.category)}
                      </span>
                      <span className="text-xs flex-shrink-0" style={{ color: "var(--app-text-secondary)" }}>
                        {fromExpenses ? (
                          <>
                            <span className="amount" style={{ color: "var(--app-text-primary)" }}>
                              {format({ base: summed, default: summedDefault }, 0)}
                            </span>
                            {!amountsOnly && <> · {pct.toFixed(0)}%</>}
                          </>
                        ) : (
                          <>
                            <span className="amount" style={{ color: "var(--app-text-primary)" }}>
                              {format({ base: cat.spent, default: cat.spent_default }, 0)}
                            </span>
                            {cat.budget > 0 && <> · {pct.toFixed(0)}%</>}
                          </>
                        )}
                      </span>
                    </div>
                    <div
                      className="h-1 rounded-full overflow-hidden"
                      style={{ backgroundColor: "var(--app-secondary-bg)" }}
                    >
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${barPct}%`,
                          backgroundColor: isHot ? "var(--app-danger)" : getCategoryColor(cat.category),
                        }}
                      />
                    </div>
                  </div>
                </button>
              </div>

              {/* Subcategories */}
              {hasSubs && isExpanded && (
                <div
                  className="ml-6 pl-3 mb-1"
                  style={{ borderLeft: "2px solid var(--app-border)" }}
                >
                  {visibleSubs.map((sub) => (
                    <SubRow
                      key={sub.slug}
                      sub={sub}
                      parentColor={getCategoryColor(cat.category)}
                      fromExpenses={fromExpenses}
                      amountsOnly={amountsOnly}
                      summed={totals.bySub.get(`${cat.category}/${sub.slug}`) ?? 0}
                      summedDefault={totals.bySubDefault.get(`${cat.category}/${sub.slug}`) ?? 0}
                      denom={denom}
                      isSelected={
                        selected?.category === cat.category && selected.subcategory === sub.slug
                      }
                      onSelect={() => selectSub(cat.category, sub.slug)}
                      format={format}
                      formatLive={formatLive}
                      showPctInsteadOfBudget={displayMode === "default"}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface SubRowProps {
  sub: SubcategoryBudgetEntry;
  parentColor: string;
  /** Show `summed` instead of the server's month figures. */
  fromExpenses: boolean;
  amountsOnly: boolean;
  summed: number;
  summedDefault: number;
  /** Amount that fills the bar when `fromExpenses` is set. */
  denom: number;
  isSelected: boolean;
  onSelect: () => void;
  format: (amounts: { base: number; default: number }, decimals?: number) => string;
  formatLive: (amountBase: number, decimals?: number) => string;
  /** In default-currency mode, show `· %` instead of `/ budget` (budgets are stored in base currency). */
  showPctInsteadOfBudget: boolean;
}

function SubRow({
  sub,
  parentColor,
  fromExpenses,
  amountsOnly,
  summed,
  summedDefault,
  denom,
  isSelected,
  onSelect,
  format,
  formatLive,
  showPctInsteadOfBudget,
}: SubRowProps) {
  const hasBudget = sub.budget > 0;
  const pct = fromExpenses
    ? (summed / denom) * 100
    : hasBudget
    ? sub.percentage
    : 0;
  const barPct = Math.min(100, pct);
  const isHot = !fromExpenses && hasBudget && pct > 90;

  return (
    <button
      type="button"
      onClick={onSelect}
      className="w-full flex items-center gap-2 py-1.5 text-left rounded-lg px-2"
      style={{
        border: "none",
        background: isSelected ? "var(--app-card-alt-bg)" : "transparent",
        cursor: "pointer",
      }}
    >
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="text-xs truncate" style={{ color: "var(--app-text-primary)" }}>
            {sub.label}
          </span>
          <span className="text-[11px] flex-shrink-0" style={{ color: "var(--app-text-secondary)" }}>
            {fromExpenses ? (
              <>
                <span className="amount" style={{ color: "var(--app-text-primary)" }}>
                  {format({ base: summed, default: summedDefault }, 0)}
                </span>
                {!amountsOnly && <> · {pct.toFixed(0)}%</>}
              </>
            ) : (
              <>
                <span className="amount" style={{ color: "var(--app-text-primary)" }}>
                  {format({ base: sub.spent, default: sub.spent_default }, 0)}
                </span>
                {hasBudget &&
                  (showPctInsteadOfBudget ? (
                    <> · {pct.toFixed(0)}%</>
                  ) : (
                    <>
                      {" / "}
                      {formatLive(sub.budget, 0)}
                    </>
                  ))}
              </>
            )}
          </span>
        </div>
        {(fromExpenses || hasBudget) && (
          <div
            className="h-0.5 rounded-full overflow-hidden"
            style={{ backgroundColor: "var(--app-secondary-bg)" }}
          >
            <div
              className="h-full rounded-full"
              style={{
                width: `${barPct}%`,
                backgroundColor: isHot ? "var(--app-danger)" : parentColor,
              }}
            />
          </div>
        )}
      </div>
    </button>
  );
}
