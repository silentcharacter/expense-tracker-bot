/** Create / edit form for a recurring expense. */

import { useState } from "react";
import type { AddRecurringRequest, CategoryInfo, RecurringItem } from "../../api/types";
import { AmountInput, parseAmount } from "../form/AmountInput";
import { CategoryPicker, isSubcategoryMissing } from "../form/CategoryPicker";
import { DayOfMonthPicker } from "../form/DayOfMonthPicker";
import { FormSheet } from "../form/FormSheet";
import { DescriptionInput } from "../form/controls";

interface RecurringDrawerProps {
  defaultCurrency: string;
  baseCurrency: string;
  categories: CategoryInfo[];
  /** Present when editing an existing item. */
  initialValues?: RecurringItem;
  onConfirm: (entry: AddRecurringRequest) => Promise<void>;
  onClose: () => void;
}

export function RecurringDrawer({
  defaultCurrency,
  baseCurrency,
  categories,
  initialValues,
  onConfirm,
  onClose,
}: RecurringDrawerProps) {
  const isEditing = Boolean(initialValues);
  const initialCurrency = (initialValues?.local_currency || defaultCurrency).toUpperCase();
  const [description, setDescription] = useState(initialValues?.description ?? "");
  const [amount, setAmount] = useState(initialValues ? String(initialValues.amount_local) : "");
  const [currency, setCurrency] = useState(initialCurrency);
  const [day, setDay] = useState(initialValues?.day_of_month ?? 1);
  const [category, setCategory] = useState(initialValues?.category ?? "");
  const [subcategory, setSubcategory] = useState(initialValues?.subcategory ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const valid =
    description.trim().length > 0 &&
    parseAmount(amount) > 0 &&
    (categories.length === 0 || !!category) &&
    !isSubcategoryMissing(categories, category, subcategory);

  async function submit() {
    if (!valid) return;
    setSaving(true);
    setError(null);
    try {
      await onConfirm({
        description: description.trim(),
        amount_local: parseAmount(amount),
        local_currency: currency,
        day_of_month: day,
        category,
        subcategory,
      });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }

  const addLabel = valid ? `Add · ${amount} ${currency} monthly` : "Add recurring";

  return (
    <FormSheet
      title={isEditing ? "Edit recurring expense" : "New recurring expense"}
      submitLabel={isEditing ? "Save" : addLabel}
      valid={valid}
      saving={saving}
      error={error}
      onSubmit={() => void submit()}
      onClose={onClose}
    >
      <AmountInput
        amount={amount}
        currency={currency}
        currencies={[initialCurrency, defaultCurrency, baseCurrency, "USD", "EUR", "THB", "RUB"]}
        autoFocus={!isEditing}
        onAmountChange={setAmount}
        onCurrencyChange={setCurrency}
      />
      <DescriptionInput
        value={description}
        placeholder="What for? e.g. Netflix"
        onChange={setDescription}
      />
      <CategoryPicker
        categories={categories}
        category={category}
        subcategory={subcategory}
        onChange={(cat, sub) => {
          setCategory(cat);
          setSubcategory(sub);
        }}
      />
      <DayOfMonthPicker value={day} onChange={setDay} />
    </FormSheet>
  );
}
