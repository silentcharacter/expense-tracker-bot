import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { readSnapshot } from "../api/cache";
import { fetchSettings } from "../api/settings";
import type { UserSettings } from "../api/types";
import { deviceTimeZone, isValidTimeZone, todayInTz } from "../utils/dates";

interface UserContextValue {
  user: UserSettings | null;
  isLoading: boolean;
  error: string | null;
  refreshUser: () => Promise<void>;
  /** Take the settings that came with the main data; null when that load failed. */
  applySettings: (settings: UserSettings | null) => void;
  /** Effective IANA timezone (device zone only if settings failed to load). */
  timezone: string;
  /** "Today" as YYYY-MM-DD in `timezone`. */
  today: string;
  /** True when the user has no personal timezone (server default is used). */
  timezoneIsDefault: boolean;
  /** Today's YYYY-MM-DD in `timezone`, computed from the current clock. */
  todayInTz: () => string;
}

const initialTz = deviceTimeZone();

/** Zone to use for `settings`. The device zone is only a fallback for a failed
 * settings load (or a zone this WebView does not know), never the normal path. */
export function effectiveTimezone(settings: UserSettings | null): string {
  return settings?.timezone && isValidTimeZone(settings.timezone)
    ? settings.timezone
    : deviceTimeZone();
}

const UserContext = createContext<UserContextValue>({
  user: null,
  isLoading: true,
  error: null,
  refreshUser: async () => {},
  applySettings: () => {},
  timezone: initialTz,
  today: todayInTz(initialTz),
  timezoneIsDefault: true,
  todayInTz: () => todayInTz(initialTz),
});

export function UserProvider({ children }: { children: ReactNode }) {
  // Last session's settings until useMainData delivers fresh ones. Their `today`
  // may be yesterday, so it is dropped and computed from the clock instead.
  const [user, setUser] = useState<UserSettings | null>(() => {
    const saved = readSnapshot()?.settings;
    return saved ? { ...saved, today: undefined } : null;
  });
  const [isLoading, setIsLoading] = useState(user === null);
  const [error, setError] = useState<string | null>(null);

  const refreshUser = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const settings = await fetchSettings();
      setUser(settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load user");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const applySettings = useCallback((settings: UserSettings | null) => {
    if (settings) {
      setUser(settings);
      setError(null);
    }
    setIsLoading(false);
  }, []);

  const value = useMemo<UserContextValue>(() => {
    const tz = effectiveTimezone(user);
    const serverToday =
      user?.timezone && user.today && /^\d{4}-\d{2}-\d{2}$/.test(user.today)
        ? user.today
        : null;
    return {
      user,
      isLoading,
      error,
      refreshUser,
      applySettings,
      timezone: tz,
      today: serverToday ?? todayInTz(tz),
      timezoneIsDefault: user ? (user.timezone_is_default ?? !user.timezone) : true,
      todayInTz: () => todayInTz(tz),
    };
  }, [user, isLoading, error, refreshUser, applySettings]);

  return (
    <UserContext.Provider value={value}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser(): UserContextValue {
  return useContext(UserContext);
}
