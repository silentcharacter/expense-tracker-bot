/** Small building blocks shared by the expense forms. */

import type { ReactNode } from "react";

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <div
        className="flex justify-between gap-2 text-xs mb-2"
        style={{ color: "var(--app-text-secondary)" }}
      >
        <span>{label}</span>
        {hint && <span>{hint}</span>}
      </div>
      {children}
    </div>
  );
}

/** Colors of a chip-like control; selected ones use the accent fill. */
export function chipStyle(selected: boolean) {
  return {
    background: selected ? "var(--app-accent)" : "var(--app-secondary-bg)",
    color: selected ? "#fff" : "var(--app-text-primary)",
    border: "none",
  };
}

export const CHIP_CLASS = "max-w-full truncate rounded-full px-3 py-2 text-[13px]";

interface ChipProps {
  selected?: boolean;
  onClick: () => void;
  children: ReactNode;
}

export function Chip({ selected = false, onClick, children }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={CHIP_CLASS}
      style={chipStyle(selected)}
    >
      {children}
    </button>
  );
}

interface SummaryRowProps {
  icon: ReactNode;
  label: string;
  /** Right-hand action text; without it the row is not tappable. */
  action?: string;
  onClick?: () => void;
}

/** Collapsed value of a picker: icon, label and a "Change" action. */
export function SummaryRow({ icon, label, action, onClick }: SummaryRowProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!action}
      className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm text-left"
      style={{ background: "var(--app-secondary-bg)", color: "var(--app-text-primary)", border: "none" }}
    >
      <span className="flex-shrink-0 text-xl leading-none">{icon}</span>
      <span className="flex-1 min-w-0 truncate">{label}</span>
      {action && (
        <span className="text-[13px] flex-shrink-0" style={{ color: "var(--app-accent)" }}>
          {action}
        </span>
      )}
    </button>
  );
}

interface DescriptionInputProps {
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}

export function DescriptionInput({ value, placeholder, onChange }: DescriptionInputProps) {
  // 16px text: iOS zooms the page into any smaller input on focus.
  return (
    <input
      type="text"
      aria-label="Description"
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-xl px-3 py-2.5 text-base outline-none"
      style={{
        background: "var(--app-secondary-bg)",
        color: "var(--app-text-primary)",
        border: "1px solid var(--app-border)",
      }}
    />
  );
}
