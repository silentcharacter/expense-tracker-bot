import { api } from "./client";
import type { BootstrapResponse } from "./types";

/** All main-screen data for the month `offset` months from the current one. */
export function fetchBootstrap(offset = 0): Promise<BootstrapResponse> {
  return api.get<BootstrapResponse>(
    "/bootstrap",
    offset !== 0 ? { offset: String(offset) } : undefined,
  );
}
