import { readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test, vi } from "vitest";
import { acquireServerLock, HEARTBEAT_MS, LOCK_FILE } from "../src/data-lock.ts";
import { tempDir } from "./helpers.ts";

/** A lock written by another process on this host that is still running (the test runner's parent). */
function otherServer(dir: string) {
  const info = { pid: process.ppid, host: hostname(), kind: "server", startedAt: 1 };
  writeFileSync(join(dir, LOCK_FILE), JSON.stringify(info));
  return info;
}
const holder = (dir: string) => JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")).pid;

afterEach(() => vi.useRealTimers());

describe("the server's lock beside a running server", () => {
  test("a command started beside the server leaves the server's lock in place", () => {
    const dir = tempDir();
    otherServer(dir);
    const lock = acquireServerLock(dir);
    expect(lock.stillOurs()).toBe(false);
    lock.release();
    // The running server's lock is still there, so a restore still sees it.
    expect(holder(dir)).toBe(process.ppid);
  });

  test("when the other server's lock goes stale, this one takes it over and keeps it", () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    const dir = tempDir();
    otherServer(dir);
    const lock = acquireServerLock(dir);
    // The other server stops touching its lock: after the stale time it is no longer live.
    vi.advanceTimersByTime(HEARTBEAT_MS * 5);
    expect(holder(dir)).toBe(process.pid);
    expect(lock.stillOurs()).toBe(true);
    lock.release();
    expect(() => readFileSync(join(dir, LOCK_FILE))).toThrow();
  });

  test("a stale lock is taken over at once", () => {
    const dir = tempDir();
    writeFileSync(
      join(dir, LOCK_FILE),
      JSON.stringify({ pid: 999_999_999, host: hostname(), kind: "server", startedAt: 1 }),
    );
    const lock = acquireServerLock(dir);
    expect(lock.stillOurs()).toBe(true);
    lock.release();
  });
});
