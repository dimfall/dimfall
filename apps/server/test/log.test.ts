import { describe, expect, test } from "vitest";
import { createLog } from "../src/log.ts";

const capture = (level?: Parameters<typeof createLog>[0]) => {
  const lines: Record<string, string>[] = [];
  const log = createLog(
    level,
    (l) => lines.push(JSON.parse(l)),
    () => Date.UTC(2026, 11, 12),
  );
  return { log, lines };
};

describe("server log", () => {
  test("writes JSON lines with time, level and message", () => {
    const { log, lines } = capture();
    log.info("Started");
    expect(lines).toEqual([{ time: "2026-12-12T00:00:00.000Z", level: "info", msg: "Started" }]);
  });

  test("leaves out what is below LOG_LEVEL", () => {
    const { log, lines } = capture("warn");
    log.debug("a");
    log.info("b");
    log.warn("c");
    log.error("d");
    expect(lines.map((l) => l.msg)).toEqual(["c", "d"]);
  });

  test("a module's line about a failure is a warning, anything else is info", () => {
    const { log, lines } = capture();
    log.line("Polling Jellyfin failed: timeout");
    log.line("Tautulli on Plex could not be read (401)");
    log.line("Setup code: 1234");
    expect(lines.map((l) => l.level)).toEqual(["warn", "warn", "info"]);
  });
});
