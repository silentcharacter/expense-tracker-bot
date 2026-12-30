import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/globals.css";
import App from "./App";

const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;
if (dsn) {
  // Keep errors thrown before the Sentry chunk arrives and report them then.
  const early: unknown[] = [];
  const onError = (e: ErrorEvent) => early.push(e.error ?? e.message);
  const onRejection = (e: PromiseRejectionEvent) => early.push(e.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  // A second in, so it does not compete with the first data request.
  setTimeout(() => {
    import("./sentry")
      .then(({ startSentry }) => {
        window.removeEventListener("error", onError);
        window.removeEventListener("unhandledrejection", onRejection);
        startSentry(dsn, early);
      })
      .catch(() => {
        /* offline or blocked: the app works without error reporting */
      });
  }, 1000);
}

const root = document.getElementById("root");
if (!root) throw new Error("Root element not found");

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
);
