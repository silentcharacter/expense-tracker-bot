/** Category tiles that collapse into one row once picked, plus subcategory chips. */

import { useState } from "react";
import type { CategoryInfo } from "../../api/types";
import { useTelegram } from "../../hooks/useTelegram";
import {
  CATEGORY_CONFIG,
  getCategoryLabel,
  getCategoryShortLabel,
  getCustomCategoryColor,
} from "../../utils/categories";
import { Chip, Field, SummaryRow, chipStyle } from "./controls";

/** Built-in categories show their emoji, user-made ones a colored initial. */
function CategoryIcon({ slug, label }: { slug: string; label: string }) {
  const config = CATEGORY_CONFIG[slug];
  if (config) return <>{config.emoji}</>;
  return (
    <span
      className="inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-semibold"
      style={{ background: getCustomCategoryColor(slug), color: "#1c232c" }}
    >
      {(Array.from(label.trim())[0] ?? "?").toUpperCase()}
    </span>
  );
}

/** True when the category has subcategories but none is chosen yet. */
export function isSubcategoryMissing(
  categories: CategoryInfo[],
  category: string,
  subcategory: string,
): boolean {
  const subs = categories.find((c) => c.slug === category)?.subcategories ?? [];
  return subs.length > 0 && !subcategory;
}

interface CategoryPickerProps {
  /** May be empty while loading; the current category is then shown read-only. */
  categories: CategoryInfo[];
  category: string;
  subcategory: string;
  onChange: (category: string, subcategory: string) => void;
}

export function CategoryPicker({ categories, category, subcategory, onChange }: CategoryPickerProps) {
  const { hapticFeedback } = useTelegram();
  const [open, setOpen] = useState(false);

  if (categories.length === 0 && !category) return null;

  const current = categories.find((c) => c.slug === category);
  const label = current?.label ?? getCategoryLabel(category);
  const showGrid = categories.length > 0 && (open || !category);
  const subcategories = current?.subcategories ?? [];

  function pickCategory(slug: string) {
    hapticFeedback?.selectionChanged();
    setOpen(false);
    if (slug !== category) onChange(slug, "");
  }

  function pickSubcategory(slug: string) {
    hapticFeedback?.selectionChanged();
    onChange(category, slug);
  }

  const hint =
    !showGrid && isSubcategoryMissing(categories, category, subcategory)
      ? "Pick a subcategory"
      : undefined;

  return (
    <Field label="Category" hint={hint}>
      {showGrid ? (
        <div className="grid grid-cols-4 gap-2">
          {categories.map((c) => (
            <button
              key={c.slug}
              type="button"
              aria-label={c.label}
              aria-pressed={c.slug === category}
              onClick={() => pickCategory(c.slug)}
              className="min-w-0 flex flex-col items-center gap-1 rounded-xl px-1 py-2"
              style={chipStyle(c.slug === category)}
            >
              <span className="h-7 flex items-center text-[22px] leading-none">
                <CategoryIcon slug={c.slug} label={c.label} />
              </span>
              <span className="w-full text-center text-[11px] truncate">
                {getCategoryShortLabel(c.slug, c.label)}
              </span>
            </button>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <SummaryRow
            icon={<CategoryIcon slug={category} label={label} />}
            label={label}
            action={categories.length > 0 ? "Change" : undefined}
            onClick={() => setOpen(true)}
          />
          {subcategories.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {subcategories.map((s) => (
                <Chip
                  key={s.slug}
                  selected={s.slug === subcategory}
                  onClick={() => pickSubcategory(s.slug)}
                >
                  {s.label}
                </Chip>
              ))}
            </div>
          )}
        </div>
      )}
    </Field>
  );
}
