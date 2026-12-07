import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useAppUpdate } from "../src/platform/pwa.ts";

describe("Reload in the update notice", () => {
  const reload = vi.fn();
  const sw = new EventTarget();
  const original = window.location;
  beforeEach(() => {
    vi.useFakeTimers();
    reload.mockClear();
    Object.defineProperty(window, "location", {
      value: { ...original, reload },
      configurable: true,
    });
    Object.defineProperty(navigator, "serviceWorker", { value: sw, configurable: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, "location", { value: original, configurable: true });
  });

  test("reloads once the new worker takes control, and only once", () => {
    const { result } = renderHook(() => useAppUpdate());
    result.current.reload();
    expect(reload).not.toHaveBeenCalled();
    sw.dispatchEvent(new Event("controllerchange"));
    vi.advanceTimersByTime(5000);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test("reloads anyway when the takeover never comes (a version waiting from an earlier visit)", () => {
    const { result } = renderHook(() => useAppUpdate());
    result.current.reload();
    vi.advanceTimersByTime(3000);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
