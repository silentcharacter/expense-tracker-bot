/** Expense date as quick chips: today, yesterday, next month, or a calendar date. */

import { useUser } from "../../context/UserContext";
import { addDays, addMonths, formatYmd } from "../../utils/dates";
import { CHIP_CLASS, Chip, Field, chipStyle } from "./controls";

interface DateChipsProps {
  /** Selected date, YYYY-MM-DD. */
  value: string;
  /** Saved date of the expense: "Next month" is the 1st of the month after it. */
  originalDate: string;
  onChange: (date: string) => void;
}

export function DateChips({ value, originalDate, onChange }: DateChipsProps) {
  const { todayInTz } = useUser();
  const today = todayInTz();
  const nextMonth = addMonths(originalDate, 1);
  const presets = [
    { label: "Today", date: today },
    { label: "Yesterday", date: addDays(today, -1) },
    { label: "Next month", date: nextMonth },
  ];
  // First match only: "Next month" of an old expense can coincide with today.
  const active = presets.find((p) => p.date === value);

  const short = { month: "short", day: "numeric" } as const;
  const customLabel = active
    ? "Pick date"
    : formatYmd(value, value.slice(0, 4) === today.slice(0, 4) ? short : { ...short, year: "numeric" });

  // The app only shows months up to the current one.
  const hiddenUntil =
    value.slice(0, 7) > today.slice(0, 7)
      ? `Moves to ${formatYmd(value, short)}. You'll see it here once that month starts.`
      : null;

  return (
    <Field label="Date">
      <div className="flex flex-wrap gap-2">
        {presets.map((p) => (
          <Chip key={p.label} selected={p === active} onClick={() => onChange(p.date)}>
            {p.label}
          </Chip>
        ))}
        <label
          className={`${CHIP_CLASS} relative overflow-hidden cursor-pointer`}
          style={chipStyle(!active)}
        >
          📅 {customLabel}
          <input
            type="date"
            aria-label="Pick date"
            value={value}
            onChange={(e) => e.target.value && onChange(e.target.value)}
            onClick={(e) => {
              // Desktop browsers open the calendar only from the hidden icon.
              try {
                e.currentTarget.showPicker?.();
              } catch {
                /* the native tap behaviour still applies */
              }
            }}
            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          />
        </label>
      </div>
      {hiddenUntil && (
        <p className="text-xs mt-2" style={{ color: "var(--app-text-secondary)" }}>
          {hiddenUntil}
        </p>
      )}
    </Field>
  );
}
