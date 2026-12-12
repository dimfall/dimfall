import { z } from "zod";

// The error body every API endpoint answers with.

/** RFC 9457 problem details with a stable machine-readable `code` (ADR 0014). */
export const problemSchema = /* @__PURE__ */ z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  code: z.string(),
  /** Field-level problems of a failed validation. */
  errors: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

/** A problem response as the API sends it. */
export type Problem = z.infer<typeof problemSchema>;

/** Error codes clients may act on. Additive within v1. */
export const ErrorCode = {
  validation: "validation_failed",
  notFound: "not_found",
  unauthorized: "unauthorized",
  forbidden: "forbidden",
  rateLimited: "rate_limited",
  internal: "internal_error",
} as const;
