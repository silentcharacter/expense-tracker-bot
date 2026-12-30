/** Budget sub-tab: summary + allocation chart + categories + recurring.
 *
 * Mutation flows (add/edit/delete category, subcategory, recurring) are handled
 * with lightweight drawer components inline here. After each mutation we call
 * `refetch` on MainPage's useMainData so the rest of the app sees fresh data.
 */

import { Suspense, lazy, useState } from "react";
import { updateBudgets } from "../../api/budgets";
import { createCategory, createSubcategory, deleteCategory, deleteSubcategory } from "../../api/categories";
import { addRecurring, deleteRecurring, logRecurring, updateRecurring } from "../../api/recurring";
import type {
  AddRecurringRequest,
  BudgetsResponse,
  RecurringItem,
  RecurringResponse,
  UpdateRecurringRequest,
} from "../../api/types";
import { useTelegram } from "../../hooks/useTelegram";
import { getCategoryEmoji } from "../../utils/categories";
import { BudgetCategories } from "../budget/BudgetCategories";
import { BudgetSummaryCard } from "../budget/BudgetSummaryCard";
import { RecurringDrawer } from "../budget/RecurringDrawer";
import { RecurringSection } from "../budget/RecurringSection";
import { SkeletonBlock } from "../shared/Skeleton";

// Recharts is over half of the bundle and only this chart needs it. If the chunk
// cannot be loaded, the tab renders without the chart.
const BudgetAllocationChart = lazy(() =>
  import("../budget/BudgetAllocationChart")
    .then((m) => ({ default: m.BudgetAllocationChart }))
    .catch(() => ({ default: () => null })),
);

interface BudgetTabProps {
  budgets: BudgetsResponse | null;
  recurring: RecurringResponse | null;
  refetch: () => Promise<void>;
}

export function BudgetTab({ budgets, recurring, refetch }: BudgetTabProps) {
  const [showAddCategory, setShowAddCategory] = useState(false);
  const [addSubFor, setAddSubFor] = useState<{ slug: string; label: string } | null>(null);
  const [showAddRecurring, setShowAddRecurring] = useState(false);
  const [editingRecurring, setEditingRecurring] = useState<RecurringItem | null>(null);
  const { showConfirm } = useTelegram();

  const entries = budgets?.budgets ?? [];

  async function handleEditSub(catSlug: string, subSlug: string, amount: number) {
    await updateBudgets({ [`${catSlug}/${subSlug}`]: amount });
    await refetch();
  }

  async function handleDeleteSub(catSlug: string, subSlug: string) {
    const ok = await showConfirm("Delete this subcategory?");
    if (!ok) return;
    await deleteSubcategory(catSlug, subSlug);
    await refetch();
  }

  async function handleDeleteCat(catSlug: string) {
    const ok = await showConfirm("Delete this category and all its subcategories?");
    if (!ok) return;
    await deleteCategory(catSlug);
    await refetch();
  }

  async function handleCreateCategory(label: string) {
    await createCategory(label);
    await refetch();
  }

  async function handleCreateSub(catSlug: string, label: string) {
    await createSubcategory(catSlug, label);
    await refetch();
  }

  async function handleAddRecurring(entry: AddRecurringRequest) {
    await addRecurring(entry);
    await refetch();
  }

  async function handleEditRecurring(id: string, entry: UpdateRecurringRequest) {
    await updateRecurring(id, entry);
    await refetch();
  }

  async function handleDeleteRecurring(id: string) {
    await deleteRecurring(id);
    await refetch();
  }

  async function handleLogRecurring(id: string): Promise<'ok' | 'already_logged'> {
    const result = await logRecurring(id);
    if (result === 'ok') await refetch();
    return result;
  }

  return (
    <div className="flex flex-col">
      <BudgetSummaryCard
        budgets={entries}
        totalBudget={budgets?.total_budget ?? 0}
        totalSpent={budgets?.total_spent ?? 0}
        totalSpentTrip={budgets?.total_spent_trip ?? 0}
      />
      <Suspense fallback={<SkeletonBlock height={220} className="rounded-xl mb-3" />}>
        <BudgetAllocationChart budgets={entries} />
      </Suspense>
      <BudgetCategories
        budgets={entries}
        onEditSubcategory={handleEditSub}
        onAddCategory={() => setShowAddCategory(true)}
        onAddSubcategory={(slug, label) => setAddSubFor({ slug, label })}
        onDeleteSubcategory={handleDeleteSub}
        onDeleteCategory={handleDeleteCat}
      />
      {recurring && (
        <RecurringSection
          data={recurring}
          onAdd={() => setShowAddRecurring(true)}
          onDelete={handleDeleteRecurring}
          onLog={handleLogRecurring}
          onEdit={(item) => setEditingRecurring(item)}
        />
      )}

      {showAddCategory && (
        <SimpleInputDrawer
          title="New category"
          placeholder="Category name"
          confirmLabel="Create category"
          onConfirm={handleCreateCategory}
          onClose={() => setShowAddCategory(false)}
        />
      )}

      {addSubFor && (
        <SimpleInputDrawer
          title={`Add subcategory to ${getCategoryEmoji(addSubFor.slug)} ${addSubFor.label}`}
          placeholder="Subcategory name"
          confirmLabel="Add subcategory"
          onConfirm={(label) => handleCreateSub(addSubFor.slug, label)}
          onClose={() => setAddSubFor(null)}
        />
      )}

      {showAddRecurring && recurring && (
        <RecurringDrawer
          defaultCurrency={recurring.default_currency}
          baseCurrency={recurring.base_currency}
          categories={entries.map((b) => ({
            slug: b.category,
            label: b.label,
            subcategories: b.subcategories.map((s) => ({ slug: s.slug, label: s.label })),
          }))}
          onConfirm={handleAddRecurring}
          onClose={() => setShowAddRecurring(false)}
        />
      )}

      {editingRecurring && recurring && (
        <RecurringDrawer
          key={editingRecurring.id}
          defaultCurrency={recurring.default_currency}
          baseCurrency={recurring.base_currency}
          categories={entries.map((b) => ({
            slug: b.category,
            label: b.label,
            subcategories: b.subcategories.map((s) => ({ slug: s.slug, label: s.label })),
          }))}
          initialValues={editingRecurring}
          onConfirm={(entry) =>
            handleEditRecurring(editingRecurring.id, {
              description: entry.description,
              amount_local: entry.amount_local,
              local_currency: entry.local_currency ?? editingRecurring.local_currency,
              day_of_month: entry.day_of_month ?? editingRecurring.day_of_month,
              category: entry.category ?? editingRecurring.category,
              subcategory: entry.subcategory ?? editingRecurring.subcategory,
            })
          }
          onClose={() => setEditingRecurring(null)}
        />
      )}
    </div>
  );
}

// ── Simple text-input drawer ────────────────────────────────────────────────

interface SimpleInputDrawerProps {
  title: string;
  placeholder: string;
  confirmLabel: string;
  onConfirm: (value: string) => Promise<void>;
  onClose: () => void;
}

function SimpleInputDrawer({ title, placeholder, confirmLabel, onConfirm, onClose }: SimpleInputDrawerProps) {
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (!value.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await onConfirm(value.trim());
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  function handleKey(e: React.KeyboardEvent) {
    if (e.key === "Enter") void confirm();
    if (e.key === "Escape") onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end"
      style={{ background: "rgba(0,0,0,0.5)" }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="rounded-t-2xl p-4 flex flex-col gap-3"
        style={{ background: "var(--app-bg)" }}
      >
        <div className="flex items-center justify-between">
          <p className="text-sm font-semibold" style={{ color: "var(--app-text-primary)" }}>
            {title}
          </p>
          <button
            className="text-xs px-2 py-1 rounded"
            style={{ color: "var(--app-text-secondary)", border: "none", background: "transparent" }}
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
        <input
          type="text"
          placeholder={placeholder}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={handleKey}
          autoFocus
          className="w-full rounded-xl px-3 py-2.5 text-sm outline-none"
          style={{
            background: "var(--app-secondary-bg)",
            color: "var(--app-text-primary)",
            border: "1px solid var(--app-border)",
          }}
        />
        {error && (
          <p className="text-xs text-center" style={{ color: "var(--app-danger)" }}>
            {error}
          </p>
        )}
        <button
          disabled={!value.trim() || saving}
          onClick={confirm}
          className="w-full py-3 rounded-xl text-sm font-semibold"
          style={{
            background: value.trim() ? "var(--app-accent)" : "var(--app-secondary-bg)",
            color: value.trim() ? "#fff" : "var(--app-text-secondary)",
            border: "none",
          }}
        >
          {saving ? "Saving…" : confirmLabel}
        </button>
      </div>
    </div>
  );
}
