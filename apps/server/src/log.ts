/** The server's log: one JSON line per message on standard output, filtered by `LOG_LEVEL`. */

/** Log levels, lowest first. */
export type LogLevel = "debug" | "info" | "warn" | "error";

const ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Modules log plain sentences; a sentence about something that went wrong is a warning. */
const TROUBLE =
  /\b(fail(ed|s)?|error|could not|cannot|left out|rate limit|refused|denied|timed? out|unauthori[sz]ed)\b/i;

export function createLog(
  level: LogLevel = "info",
  write: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
  now: () => number = Date.now,
) {
  const at = (l: LogLevel) => (msg: string) => {
    if (ORDER[l] < ORDER[level]) return;
    write(JSON.stringify({ time: new Date(now()).toISOString(), level: l, msg }));
  };
  const log = { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") };
  return {
    ...log,
    /** For modules that take a `log(line)`: the level follows from what the line says. */
    line: (msg: string) => (TROUBLE.test(msg) ? log.warn(msg) : log.info(msg)),
  };
}
