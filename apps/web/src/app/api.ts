import { createApiClient } from "@dimfall/api-client";
import { origin } from "../platform/index.ts";

// An absolute URL, so a native shell can swap the origin for a server address later.
export const api = createApiClient({
  baseUrl: `${origin()}/api/v1`,
  // Looked up per call, so test doubles installed later are used.
  fetch: (request) => globalThis.fetch(request),
});

/** An RFC 9457 problem from the API. Clients act on `code`, never on the text. */
export class ApiProblem extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, title: string) {
    super(title);
    this.status = status;
    this.code = code;
  }
}

/** Throws an `ApiProblem` for an error answer, and returns the data otherwise. */
export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.error !== undefined || !result.response.ok) {
    const e = result.error as { code?: string; title?: string } | undefined;
    throw new ApiProblem(
      result.response.status,
      e?.code ?? "unknown",
      e?.title ?? result.response.statusText,
    );
  }
  return result.data as T;
}

/** The HTTP status of an error answer, if the error is one. */
export function problemStatus(error: unknown): number | undefined {
  return error instanceof ApiProblem ? error.status : undefined;
}

/** The machine-readable `code` of an API problem, or of any error object that carries one. */
export function problemCode(error: unknown): string | undefined {
  if (error instanceof ApiProblem) return error.code;
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code: unknown }).code)
    : undefined;
}
