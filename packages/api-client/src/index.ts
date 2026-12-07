import createClient, { type ClientOptions } from "openapi-fetch";
import type { paths } from "./schema.d.ts";

export * from "./auth.ts";
export type { components, paths } from "./schema.d.ts";

/**
 * The only way the app talks to the backend (ADR 0010). Generated types come from the OpenAPI
 * spec (`pnpm gen:api`); never edit `schema.d.ts` by hand.
 */
export function createApiClient(options: ClientOptions = {}) {
  return createClient<paths>({ baseUrl: "/api/v1", ...options });
}

export type ApiClient = ReturnType<typeof createApiClient>;
