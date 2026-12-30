/** Everything the single-page UI shows for one month, from GET /api/bootstrap.
 *
 * Stale-while-revalidate: a cached month (or, right after launch, the snapshot
 * of the last session) is shown at once and replaced when the response arrives.
 * `isLoading` is true during any fetch; check `summary` for "nothing to show yet".
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchBootstrap } from "../api/bootstrap";
import { clearCache, getCached, readSnapshot, setCached, writeSnapshot } from "../api/cache";
import type { BootstrapResponse, UserSettings } from "../api/types";
import { effectiveTimezone, useUser } from "../context/UserContext";
import { addMonths, monthStart } from "../utils/dates";

export type MainData = {
  [K in "summary" | "budgets" | "expenses" | "recurring" | "trips"]: BootstrapResponse[K] | null;
};

export interface UseMainDataResult extends MainData {
  isLoading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
}

const EMPTY: MainData = {
  summary: null,
  budgets: null,
  expenses: null,
  recurring: null,
  trips: null,
};

/** Amounts depend on the currencies, day grouping on the timezone. */
function cacheKey(settings: UserSettings | null, month: string): string {
  return [settings?.base_currency, settings?.default_currency, effectiveTimezone(settings), month].join(":");
}

/** The month's cached data, falling back to last session's snapshot if it is that month. */
function lookup(key: string, month: string): ReturnType<typeof getCached> {
  const cached = getCached(key);
  if (cached) return cached;
  const snapshot = readSnapshot();
  if (!snapshot || snapshot.summary.date_range.start !== month) return null;
  return cacheKey(snapshot.settings, month) === key ? { data: snapshot, isFresh: false } : null;
}

export function useMainData(monthOffset = 0): UseMainDataResult {
  const { user, today, applySettings } = useUser();
  const month = addMonths(monthStart(today), monthOffset);
  const key = cacheKey(user, month);

  const [data, setData] = useState<MainData>(() => lookup(key, month)?.data ?? EMPTY);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Only the latest request may touch state: older ones can predate a mutation. */
  const latestRequest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestRequest.current;
    setIsLoading(true);
    setError(null);
    try {
      const bundle = await fetchBootstrap(monthOffset);
      if (request !== latestRequest.current) return;
      // Cache first: new settings change `key`, and the effect must then find this entry.
      setCached(cacheKey(bundle.settings, bundle.summary.date_range.start), bundle);
      if (monthOffset === 0) writeSnapshot(bundle);
      applySettings(bundle.settings);
      setData(bundle);
    } catch (err) {
      if (request !== latestRequest.current) return;
      setError(err instanceof Error ? err.message : "Failed to load data");
      applySettings(null);
    } finally {
      if (request === latestRequest.current) setIsLoading(false);
    }
  }, [monthOffset, applySettings]);

  // `load` changes identity with the month; the effect below must depend on `key` alone.
  const loadRef = useRef(load);
  loadRef.current = load;

  const refetch = useCallback(async () => {
    clearCache();
    await loadRef.current();
  }, []);

  useEffect(() => {
    const cached = lookup(key, month);
    setData(cached?.data ?? EMPTY);
    if (cached?.isFresh) {
      latestRequest.current++; // drop a response still in flight for another month
      setError(null);
      setIsLoading(false);
      return;
    }
    void loadRef.current();
  }, [key, month]);

  useEffect(() => {
    function onVisible() {
      if (document.visibilityState === "visible") void refetch();
    }
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refetch]);

  const { summary, budgets, expenses, recurring, trips } = data;
  return { summary, budgets, expenses, recurring, trips, isLoading, error, refetch };
}
