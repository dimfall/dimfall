import assert from "node:assert/strict";
import { test } from "node:test";
import { merge, notices } from "./third-party-notices.mjs";

test("lists every package once, sorted, with its license text", () => {
  const list = {
    MIT: [{ name: "zod", versions: ["4.0.0"], paths: ["/z"], license: "MIT" }],
    "Apache-2.0": [
      {
        name: "a-lib",
        versions: ["1.0.0"],
        paths: ["/a"],
        license: "Apache-2.0",
        homepage: "https://a",
      },
    ],
  };
  const out = notices(list, (dir) => (dir === "/a" ? ["Apache text"] : []));
  assert.ok(out.indexOf("## a-lib 1.0.0") < out.indexOf("## zod 4.0.0"));
  assert.match(out, /License: Apache-2.0\nHomepage: https:\/\/a\n\n```text\nApache text\n```/);
  assert.match(out, /## zod 4.0.0\n\nLicense: MIT\n$/);
});

test("adds only the build-time packages that ship, once", () => {
  const prod = { MIT: [{ name: "react", versions: ["19.0.0"], paths: ["/r"], license: "MIT" }] };
  const web = {
    MIT: [
      { name: "react", versions: ["19.0.0"], paths: ["/r"], license: "MIT" },
      { name: "workbox-core", versions: ["7.0.0"], paths: ["/w"], license: "MIT" },
      { name: "workbox-build", versions: ["7.0.0"], paths: ["/b"], license: "MIT" },
      { name: "vite", versions: ["7.0.0"], paths: ["/v"], license: "MIT" },
    ],
  };
  assert.deepEqual(
    merge(prod, web).all.map((p) => p.name),
    ["react", "workbox-core"],
  );
});
