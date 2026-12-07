import { describe, expect, test } from "vitest";
import { ApiProblem } from "../src/app/api.ts";
import {
  isQueuedWrite,
  mutationKeys,
  shouldRetry,
  writeRetry,
  writeRetryDelay,
} from "../src/app/query.ts";
import { refusedMarks } from "../src/features/shell/WriteFailures.tsx";

describe("queued writes", () => {
  test("wait through network trouble and a restarting server, end on a refusal", () => {
    expect(writeRetry(3, new TypeError("Failed to fetch"))).toBe(true);
    expect(writeRetry(10, new ApiProblem(502, "bad_gateway", "Bad gateway"))).toBe(true);
    expect(writeRetry(0, new ApiProblem(422, "bad_date", "No"))).toBe(false);
    expect(writeRetry(25, new TypeError("Failed to fetch"))).toBe(false);
    expect(writeRetryDelay(0)).toBe(1000);
    expect(writeRetryDelay(10)).toBe(30_000);
  });

  test("only the queued writes are told about", () => {
    expect(isQueuedWrite(mutationKeys.addEvents)).toBe(true);
    expect(isQueuedWrite(["events"])).toBe(false);
    expect(isQueuedWrite(undefined)).toBe(false);
  });

  test("a mark the server refused is told about; an undone one is not", () => {
    expect(refusedMarks({ created: [], rejected: [{ id: "a", code: "bad_date" }] })).toBe(true);
    expect(refusedMarks({ created: [], rejected: [{ id: "a", code: "deleted" }] })).toBe(false);
    expect(refusedMarks({ created: ["a"], rejected: [] })).toBe(false);
    expect(refusedMarks(undefined)).toBe(false);
  });

  test("a read without a TMDB key is not tried again: it says so at once", () => {
    expect(shouldRetry(0, new ApiProblem(503, "tmdb_key_unusable", "No key"))).toBe(false);
    expect(shouldRetry(0, new ApiProblem(503, "tmdb_unreachable", "Down"))).toBe(true);
  });
});
