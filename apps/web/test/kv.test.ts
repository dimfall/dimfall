import { afterEach, expect, test, vi } from "vitest";

// The app waits for the saved writes before its first render, so a blocked or broken IndexedDB
// must answer at once instead of leaving that wait to the timeout.
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

function stubOpen(outcome: "onblocked" | "onerror") {
  vi.stubGlobal("indexedDB", {
    open: () => {
      const req: Record<string, unknown> = {};
      queueMicrotask(() => (req[outcome] as () => void)());
      return req;
    },
  });
}

test.each(["onblocked", "onerror"] as const)("%s: reads answer at once as empty", async (o) => {
  stubOpen(o);
  const { kv } = await import("../src/platform/kv.ts");
  const started = Date.now();
  expect(await kv.get("query-writes")).toBeUndefined();
  expect(Date.now() - started).toBeLessThan(100);
});

test("without IndexedDB reads answer as empty", async () => {
  vi.stubGlobal("indexedDB", undefined);
  const { kv } = await import("../src/platform/kv.ts");
  expect(await kv.get("query-writes")).toBeUndefined();
});
