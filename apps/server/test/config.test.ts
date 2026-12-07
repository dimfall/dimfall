import { describe, expect, test } from "vitest";
import { ConfigError, loadConfig } from "../src/config.ts";

describe("loadConfig", () => {
  test("defaults from engineering §1", () => {
    const c = loadConfig({});
    expect(c).toMatchObject({
      MODE: "selfhosted",
      PORT: 8080,
      DATA_DIR: "/data",
      LOG_LEVEL: "info",
    });
    expect(c.PUBLIC_URL).toBeUndefined();
  });

  test("parses values and treats empty strings as unset", () => {
    const c = loadConfig({
      MODE: "public",
      PORT: "3000",
      TRUSTED_PROXIES: "10.0.0.1, 10.0.0.2",
      PUBLIC_URL: "",
    });
    expect(c.MODE).toBe("public");
    expect(c.PORT).toBe(3000);
    expect(c.TRUSTED_PROXIES).toEqual(["10.0.0.1", "10.0.0.2"]);
    expect(c.PUBLIC_URL).toBeUndefined();
  });

  test("stops with a readable message on invalid values", () => {
    expect(() => loadConfig({ MODE: "cloud", PORT: "abc" })).toThrow(ConfigError);
    expect(() => loadConfig({ MODE: "cloud" })).toThrow(/MODE/);
  });
});
