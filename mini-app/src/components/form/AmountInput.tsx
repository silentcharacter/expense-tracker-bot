/** Large amount field with an inline currency picker. */

import { useState } from "react";
import { Chip } from "./controls";

/** Parse a typed amount; accepts a decimal comma. NaN when empty or incomplete. */
export function parseAmount(value: string): number {
  return parseFloat(value.replace(",", "."));
}

interface AmountInputProps {
  amount: string;
  currency: string;
  currencies: string[];
  autoFocus?: boolean;
  onAmountChange: (value: string) => void;
  onCurrencyChange: (code: string) => void;
}

export function AmountInput({
  amount,
  currency,
  currencies,
  autoFocus,
  onAmountChange,
  onCurrencyChange,
}: AmountInputProps) {
  const [picking, setPicking] = useState(false);
  const options = Array.from(new Set(currencies.map((c) => c.toUpperCase())));

  function handleChange(value: string) {
    if (/^\d*[.,]?\d*$/.test(value)) onAmountChange(value);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-center gap-2.5">
        <input
          type="text"
          inputMode="decimal"
          aria-label="Amount"
          placeholder="0"
          value={amount}
          onChange={(e) => handleChange(e.target.value)}
          autoFocus={autoFocus}
          className="amount min-w-0 text-right text-4xl font-semibold outline-none bg-transparent"
          style={{ color: "var(--app-text-primary)", width: `${Math.max(3, amount.length) + 0.5}ch` }}
        />
        <button
          type="button"
          aria-label={`Currency: ${currency}`}
          aria-expanded={picking}
          onClick={() => setPicking((p) => !p)}
          className="flex-shrink-0 rounded-full px-3 py-2 text-[13px] font-medium"
          style={{
            background: "var(--app-secondary-bg)",
            color: "var(--app-text-secondary)",
            border: "none",
          }}
        >
          {currency} ▾
        </button>
      </div>
      {picking && (
        <div className="flex flex-wrap justify-center gap-2">
          {options.map((code) => (
            <Chip
              key={code}
              selected={code === currency}
              onClick={() => {
                onCurrencyChange(code);
                setPicking(false);
              }}
            >
              {code}
            </Chip>
          ))}
        </div>
      )}
    </div>
  );
}
