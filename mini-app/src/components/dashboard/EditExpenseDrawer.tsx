/** Edit form for a saved expense. */

import { useEffect, useState } from "react";
import { fetchCategories } from "../../api/categories";
import { fetchTrips } from "../../api/trips";
import type { CategoryInfo, Expense, TripEntry, UpdateExpenseRequest } from "../../api/types";
import { AmountInput, parseAmount } from "../form/AmountInput";
import { CategoryPicker, isSubcategoryMissing } from "../form/CategoryPicker";
import { DateChips } from "../form/DateChips";
import { FormSheet } from "../form/FormSheet";
import { TripChips } from "../form/TripChips";
import { DescriptionInput } from "../form/controls";

interface EditExpenseDrawerProps {
  expense: Expense;
  onConfirm: (data: UpdateExpenseRequest) => Promise<void>;
  onClose: () => void;
}

const CURRENCY_OPTIONS = ["USD", "EUR", "THB", "RUB", "GBP", "SGD", "CNY"];

export function EditExpenseDrawer({ expense, onConfirm, onClose }: EditExpenseDrawerProps) {
  const originalDate = expense.timestamp.slice(0, 10);
  const [description, setDescription] = useState(expense.description);
  const [amount, setAmount] = useState(String(expense.amount_local));
  const [currency, setCurrency] = useState(expense.local_currency.toUpperCase());
  const [category, setCategory] = useState(expense.category);
  const [subcategory, setSubcategory] = useState(expense.subcategory ?? "");
  const [date, setDate] = useState(originalDate);
  const [categories, setCategories] = useState<CategoryInfo[]>([]);
  const [tripId, setTripId] = useState(expense.trip_id ?? "");
  const [trips, setTrips] = useState<TripEntry[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetchCategories()
      .then((r) => setCategories(r.categories))
      .catch(() => {});
    // Trips are optional (Sheets backend answers 501) — the form still works.
    fetchTrips()
      .then((r) => setTrips(r.trips))
      .catch(() => {});
  }, []);

  const valid =
    description.trim().length > 0 &&
    parseAmount(amount) > 0 &&
    !!category &&
    !!date &&
    !isSubcategoryMissing(categories, category, subcategory);

  async function confirm() {
    if (!valid) return;
    setSaving(true);
    setError(null);
    try {
      await onConfirm({
        description: description.trim(),
        amount_local: parseAmount(amount),
        local_currency: currency,
        category,
        subcategory,
        date,
        trip_id: tripId,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <FormSheet
      title="Edit expense"
      submitLabel="Save"
      valid={valid}
      saving={saving}
      error={error}
      onSubmit={() => void confirm()}
      onClose={onClose}
    >
      <AmountInput
        amount={amount}
        currency={currency}
        currencies={[expense.local_currency, ...CURRENCY_OPTIONS]}
        onAmountChange={setAmount}
        onCurrencyChange={setCurrency}
      />
      <DescriptionInput value={description} placeholder="Description" onChange={setDescription} />
      <CategoryPicker
        categories={categories}
        category={category}
        subcategory={subcategory}
        onChange={(cat, sub) => {
          setCategory(cat);
          setSubcategory(sub);
        }}
      />
      <DateChips value={date} originalDate={originalDate} onChange={setDate} />
      <TripChips trips={trips} value={tripId} onChange={setTripId} />
    </FormSheet>
  );
}
