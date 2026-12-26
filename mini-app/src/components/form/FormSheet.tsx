/** Bottom sheet for expense forms: fixed header, scrolling body, pinned submit button. */

import type { ReactNode } from "react";

interface FormSheetProps {
  title: string;
  submitLabel: string;
  valid: boolean;
  saving: boolean;
  error?: string | null;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}

export function FormSheet({
  title,
  submitLabel,
  valid,
  saving,
  error,
  onSubmit,
  onClose,
  children,
}: FormSheetProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end"
      style={{ background: "rgba(0,0,0,0.5)" }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-label={title}
        className="rounded-t-2xl flex flex-col max-h-[90vh]"
        style={{ background: "var(--app-bg)" }}
      >
        <div className="flex items-center justify-between pl-4 pr-2 pt-2 flex-shrink-0">
          <p className="text-sm font-semibold" style={{ color: "var(--app-text-primary)" }}>
            {title}
          </p>
          <button
            type="button"
            aria-label="Close"
            className="w-10 h-10 text-base"
            style={{ color: "var(--app-text-secondary)", border: "none", background: "transparent" }}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-1 pb-3 flex flex-col gap-4">
          {children}
        </div>

        <div
          className="flex-shrink-0 px-4 pt-3"
          style={{
            borderTop: "1px solid var(--app-border)",
            paddingBottom: "calc(16px + env(safe-area-inset-bottom, 0px))",
          }}
        >
          {error && (
            <p className="text-xs mb-2" style={{ color: "var(--app-danger)" }}>
              {error}
            </p>
          )}
          <button
            type="button"
            disabled={!valid || saving}
            onClick={onSubmit}
            className="w-full py-3 rounded-xl text-sm font-semibold"
            style={{
              background: valid ? "var(--app-accent)" : "var(--app-secondary-bg)",
              color: valid ? "#fff" : "var(--app-text-secondary)",
              border: "none",
            }}
          >
            {saving ? "Saving…" : submitLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
