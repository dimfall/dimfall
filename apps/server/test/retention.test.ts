import { describe, expect, test } from "vitest";
import { type BackupEntry, backupsToDelete, nextNightly } from "../src/backup/retention.ts";

const DAY = 86_400_000;
const base = Date.UTC(2026, 9, 12, 3); // Monday 12 Oct 2026, 03:00 UTC

function nightlies(days: number): BackupEntry[] {
  return Array.from({ length: days }, (_, i) => ({
    name: `n${i}`,
    kind: "nightly" as const,
    createdAt: base - i * DAY,
  }));
}

describe("backupsToDelete", () => {
  test("keeps 7 nightly plus one for each of the 4 older weeks not yet covered", () => {
    const all = nightlies(40);
    const doomed = backupsToDelete(all);
    const kept = all.map((e) => e.name).filter((n) => !doomed.includes(n));
    // n0..n6 cover 6-12 Oct (two weeks). n7 (5 Oct) is in a covered week; then one per week
    // going back: n8 (4 Oct), n15, n22, n29: about four weeks of history.
    expect(kept).toEqual(["n0", "n1", "n2", "n3", "n4", "n5", "n6", "n8", "n15", "n22", "n29"]);
  });

  test("keeps the 3 newest pre-update backups, apart from the nightly count", () => {
    const pre: BackupEntry[] = Array.from({ length: 5 }, (_, i) => ({
      name: `p${i}`,
      kind: "pre-update" as const,
      createdAt: base - i * 1000,
    }));
    expect(backupsToDelete([...nightlies(3), ...pre]).sort()).toEqual(["p3", "p4"]);
  });

  test("keeps the 3 newest safety backups of a restore, on their own count", () => {
    const safety: BackupEntry[] = Array.from({ length: 4 }, (_, i) => ({
      name: `r${i}`,
      kind: "before-restore" as const,
      createdAt: base + 1000 - i,
    }));
    expect(backupsToDelete([...nightlies(7), ...safety])).toEqual(["r3"]);
  });

  test("manual backups have their own limit and never push out nightly backups", () => {
    const manual: BackupEntry[] = Array.from({ length: 5 }, (_, i) => ({
      name: `m${i}`,
      kind: "manual" as const,
      createdAt: base + 1000 + i,
    }));
    expect(backupsToDelete([...manual, ...nightlies(7)]).sort()).toEqual(["m0", "m1"]);
  });
});

test("nextNightly is the next 03:00 local time", () => {
  const before = new Date(2026, 9, 12, 2, 0).getTime();
  expect(new Date(nextNightly(before)).getHours()).toBe(3);
  expect(new Date(nextNightly(before)).getDate()).toBe(12);
  const at = new Date(2026, 9, 12, 3, 0).getTime();
  expect(new Date(nextNightly(at)).getDate()).toBe(13);
});
