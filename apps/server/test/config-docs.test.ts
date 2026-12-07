import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { configSchema } from "../src/config.ts";
import { configReference, withReference } from "../src/config-docs.ts";

const PAGE = new URL("../../docs/src/content/docs/reference/configuration.mdx", import.meta.url);

describe("the configuration reference of the docs site", () => {
  test("lists every variable the server reads", () => {
    const table = configReference();
    for (const name of Object.keys(configSchema.shape)) expect(table).toContain(`| \`${name}\` |`);
  });

  test("shows the real defaults", () => {
    const table = configReference();
    expect(table).toContain("| `PORT` | `8080` |");
    expect(table).toContain("| `ALLOW_LOOPBACK_URLS` | `false` |");
  });

  test("is up to date on the page (run pnpm gen:config-docs)", () => {
    const page = readFileSync(PAGE, "utf8");
    expect(withReference(page)).toBe(page);
  });
});
