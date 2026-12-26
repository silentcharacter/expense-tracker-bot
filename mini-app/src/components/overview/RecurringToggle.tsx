/** Segmented "All / No recurring" switch for everything below it on Overview. */

import { useTelegram } from "../../hooks/useTelegram";
import { chipStyle } from "../form/controls";

interface RecurringToggleProps {
  hideRecurring: boolean;
  onChange: (hideRecurring: boolean) => void;
}

const OPTIONS = [
  { label: "All", hide: false },
  { label: "No recurring", hide: true },
];

export function RecurringToggle({ hideRecurring, onChange }: RecurringToggleProps) {
  const { hapticFeedback } = useTelegram();

  return (
    <div
      role="group"
      aria-label="Recurring expenses filter"
      className="flex gap-1 p-1 mb-3 rounded-full"
      style={{ backgroundColor: "var(--app-secondary-bg)" }}
    >
      {OPTIONS.map(({ label, hide }) => {
        const selected = hide === hideRecurring;
        return (
          <button
            key={label}
            type="button"
            aria-pressed={selected}
            onClick={() => {
              if (selected) return;
              hapticFeedback?.selectionChanged();
              onChange(hide);
            }}
            className="flex-1 rounded-full py-1.5 text-[13px] font-medium"
            style={chipStyle(selected)}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
