import { describe, expect, test } from "vitest";
import { cleanOpenUrl, openBase, openLink } from "./open.ts";

describe("the address people get", () => {
  test("the one set for them comes first", () => {
    expect(openBase("https://tv.example.com", "http://jellyfin:8096")).toBe(
      "https://tv.example.com",
    );
  });
  test("the app's own address, when a browser can use it", () => {
    for (const url of ["http://192.168.1.20:8096", "https://tv.example.com/jf", "http://nas.local"])
      expect(openBase(null, url)).toBe(url);
  });
  test("nothing for a container name or the app's own machine", () => {
    for (const url of [
      "http://jellyfin:8096",
      "http://localhost:8096",
      "http://127.0.0.1:8096",
      "http://[::1]:8096",
      "http://host.docker.internal:8096",
      "nonsense",
    ])
      expect(openBase(null, url)).toBeNull();
  });
  test("only a plain web address is taken, without the web app's path", () => {
    expect(cleanOpenUrl(" https://tv.example.com/ ")).toBe("https://tv.example.com");
    expect(cleanOpenUrl("https://example.com/jellyfin/web/")).toBe("https://example.com/jellyfin");
    expect(cleanOpenUrl("https://example.com/web/index.html")).toBe("https://example.com");
    for (const bad of [
      "javascript:alert(1)",
      "ftp://example.com",
      "https://me:secret@example.com",
      "https://example.com/?token=1",
      "tv.example.com",
      "",
    ])
      expect(cleanOpenUrl(bad)).toBeNull();
  });
});

test("each kind of server gets the link its web app understands", () => {
  const base = "https://tv.example.com";
  expect(openLink({ kind: "jellyfin", base, machineId: "abc", itemId: "42" })).toBe(
    "https://tv.example.com/web/#/details?id=42&serverId=abc",
  );
  expect(openLink({ kind: "emby", base, machineId: null, itemId: "42" })).toBe(
    "https://tv.example.com/web/index.html#!/item?id=42",
  );
  expect(openLink({ kind: "plex", base: null, machineId: "abc", itemId: "42" })).toBe(
    "https://app.plex.tv/desktop/#!/server/abc/details?key=%2Flibrary%2Fmetadata%2F42",
  );
  expect(openLink({ kind: "plex", base: null, machineId: null, itemId: "42" })).toBeNull();
  expect(openLink({ kind: "jellyfin", base: null, machineId: "abc", itemId: "42" })).toBeNull();
});
