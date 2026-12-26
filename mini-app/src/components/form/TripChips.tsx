/** Trip attribution as chips; older trips are tucked behind "More". */

import { useState } from "react";
import type { TripEntry } from "../../api/types";
import { Chip, Field } from "./controls";

const VISIBLE_TRIPS = 4;

interface TripChipsProps {
  /** Newest first, as the API returns them. */
  trips: TripEntry[];
  value: string;
  onChange: (tripId: string) => void;
}

export function TripChips({ trips, value, onChange }: TripChipsProps) {
  const [showAll, setShowAll] = useState(false);
  if (trips.length === 0) return null;

  const visible = showAll ? trips : trips.filter((t, i) => i < VISIBLE_TRIPS || t.id === value);

  return (
    <Field label="Trip">
      <div className="flex flex-wrap gap-2">
        <Chip selected={!value} onClick={() => onChange("")}>
          No trip
        </Chip>
        {visible.map((t) => (
          <Chip key={t.id} selected={t.id === value} onClick={() => onChange(t.id)}>
            {t.emoji} {t.name}
          </Chip>
        ))}
        {visible.length < trips.length && <Chip onClick={() => setShowAll(true)}>More…</Chip>}
      </div>
    </Field>
  );
}
