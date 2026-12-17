import { ErrorCode, type Problem } from "@dimfall/core";
import type { Context, ErrorHandler, NotFoundHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/** Thrown by handlers; becomes an RFC 9457 response (ADR 0014). */
export class ApiError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly title: string;
  readonly headers: Record<string, string>;

  constructor(
    status: ContentfulStatusCode,
    code: string,
    title: string,
    detail?: string,
    headers: Record<string, string> = {},
  ) {
    super(detail ?? title);
    this.status = status;
    this.code = code;
    this.title = title;
    this.headers = headers;
  }
}

/** Builds a problem object (RFC 9457) from a status and code. */
export function problem(
  status: ContentfulStatusCode,
  code: string,
  title: string,
  extra: Partial<Pick<Problem, "detail" | "errors">> = {},
): Problem {
  return { type: `about:blank#${code}`, title, status, code, ...extra };
}

/** Answers with a problem as `application/problem+json`. */
export function sendProblem(c: Context, p: Problem, headers: Record<string, string> = {}) {
  return c.body(JSON.stringify(p), p.status as ContentfulStatusCode, {
    "content-type": "application/problem+json",
    ...headers,
  });
}

/** Turns thrown errors into problem answers; unknown errors are logged and shown as a plain 500. */
export const onError: ErrorHandler = (err, c) => {
  if (err instanceof ApiError) {
    return sendProblem(
      c,
      problem(err.status, err.code, err.title, { detail: err.message }),
      err.headers,
    );
  }
  if (err instanceof HTTPException) {
    // Framework errors (malformed JSON, wrong content type) keep their status.
    const status = err.status as ContentfulStatusCode;
    // Headers the framework set on its answer (WWW-Authenticate, Retry-After) are kept.
    const kept: Record<string, string> = {};
    for (const [name, value] of err.getResponse().headers) {
      if (name !== "content-type" && name !== "content-length") kept[name] = value;
    }
    return sendProblem(c, problem(status, `http_${status}`, err.message || "Bad request"), kept);
  }
  // Never leak internals or secrets. The log gets the root cause's message only: a query error's
  // own message would include its parameters (user IDs, e-mail addresses).
  const cause = err.cause instanceof Error ? err.cause : err;
  console.error(`Unhandled error: ${cause.name}: ${cause.message}`);
  return sendProblem(c, problem(500, ErrorCode.internal, "Something went wrong"));
};

/** Answers unknown paths with a 404 problem. */
export const onNotFound: NotFoundHandler = (c) =>
  sendProblem(c, problem(404, ErrorCode.notFound, "Not found"));
