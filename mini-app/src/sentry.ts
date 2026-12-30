/** Sentry, in its own chunk: main.tsx loads it once the app is on screen. */

import { captureException, init } from "@sentry/react";

export function startSentry(dsn: string, earlyErrors: unknown[]): void {
  init({ dsn, sendDefaultPii: true });
  earlyErrors.forEach((err) => captureException(err));
}
