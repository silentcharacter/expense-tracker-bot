/** Day of the monthly charge: a summary row that opens a 1–31 grid. */

import { useState } from "react";
import { Field, SummaryRow, chipStyle } from "./controls";

const DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

interface DayOfMonthPickerProps {
  value: number;
  onChange: (day: number) => void;
}

export function DayOfMonthPicker({ value, onChange }: DayOfMonthPickerProps) {
  const [open, setOpen] = useState(false);

  return (
    <Field label="Repeats">
      <SummaryRow
        icon="🔁"
        label={`Every month on day ${value}`}
        action={open ? "Done" : "Change"}
        onClick={() => setOpen((o) => !o)}
      />
      {open && (
        <div className="grid grid-cols-7 gap-1 mt-2">
          {DAYS.map((day) => (
            <button
              key={day}
              type="button"
              aria-pressed={day === value}
              onClick={() => {
                onChange(day);
                setOpen(false);
              }}
              className="amount h-9 rounded-lg text-[13px]"
              style={chipStyle(day === value)}
            >
              {day}
            </button>
          ))}
        </div>
      )}
      {value > 28 && (
        <p className="text-xs mt-2" style={{ color: "var(--app-text-secondary)" }}>
          In shorter months it's added on the last day.
        </p>
      )}
    </Field>
  );
}
