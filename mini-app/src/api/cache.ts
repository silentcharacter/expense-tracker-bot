/** Two-level cache for main-screen data.
 *
 * - Memory: every viewed month, treated as fresh for a minute, so switching
 *   between months does not refetch.
 * - localStorage: the last current-month response, so the next app launch can
 *   paint immediately while fresh data loads. It is always revalidated, because
 *   expenses are also added from the chat between launches.
 *
 * The snapshot is stored per Telegram user. Storage access is wrapped in
 * try/catch because Telegram's WebView can refuse it.
 */

import type { BootstrapResponse } from "./types";

const FRESH_MS = 60 * 1000;
/** Bump the version when the shape of BootstrapResponse changes. */
const SNAPSHOT_PREFIX = "expbot:snapshot:v1:";

interface Entry {
  data: BootstrapResponse;
  ts: number;
}

const memory = new Map<string, Entry>();

export function getCached(key: string): { data: BootstrapResponse; isFresh: boolean } | null {
  const entry = memory.get(key);
  return entry ? { data: entry.data, isFresh: Date.now() - entry.ts <= FRESH_MS } : null;
}

export function setCached(key: string, data: BootstrapResponse): void {
  memory.set(key, { data, ts: Date.now() });
}

function snapshotKey(): string | null {
  const id = window.Telegram?.WebApp?.initDataUnsafe?.user?.id;
  return id ? SNAPSHOT_PREFIX + id : null;
}

export function readSnapshot(): BootstrapResponse | null {
  const key = snapshotKey();
  if (!key) return null;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as BootstrapResponse) : null;
  } catch {
    return null;
  }
}

export function writeSnapshot(data: BootstrapResponse): void {
  const key = snapshotKey();
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    /* quota exceeded or storage disabled — next launch just loads normally */
  }
}

/** Forget cached months; `snapshot` also removes the copy kept on the device. */
export function clearCache({ snapshot = false } = {}): void {
  memory.clear();
  const key = snapshot ? snapshotKey() : null;
  if (!key) return;
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}
