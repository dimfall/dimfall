import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  imageTags,
  latestStable,
  migrationNotice,
  newMigrations,
  parseVersion,
  pinInstaller,
  previousRelease,
  versionProblem,
} from "./release.mjs";

const IMAGE = "ghcr.io/owner/repo";
const tags = (...versions) => versions.map((v) => `v${v}`);

describe("parseVersion", () => {
  test("takes stable versions and betas", () => {
    assert.deepEqual(parseVersion("1.2.3"), {
      text: "1.2.3",
      major: 1,
      minor: 2,
      patch: 3,
      beta: null,
    });
    assert.equal(parseVersion("1.3.0-beta.2")?.beta, 2);
  });

  test("refuses anything else", () => {
    for (const bad of ["v1.2.3", "1.2", "1.2.3-rc.1", "01.2.3", "1.2.3-beta", "1.2.3 "]) {
      assert.equal(parseVersion(bad), null, bad);
    }
  });
});

describe("versionProblem", () => {
  const released = tags("1.0.0", "1.1.0-beta.1");

  test("a new, higher version is fine", () => {
    assert.equal(versionProblem("1.1.0", released, released), null);
    assert.equal(versionProblem("1.1.0-beta.2", released, released), null);
    assert.equal(versionProblem("1.0.0", [], []), null);
  });

  test("refuses a wrong form, an existing tag and a lower version", () => {
    assert.match(versionProblem("v1.1.0", released, released) ?? "", /not X\.Y\.Z/);
    assert.match(versionProblem("1.0.0", released, released) ?? "", /already released/);
    assert.match(versionProblem("1.0.1-beta.1", released, released) ?? "", /not higher/);
  });
});

describe("previousRelease", () => {
  const history = tags("1.0.0", "1.1.0-beta.1", "1.1.0-beta.2", "1.1.0", "1.2.0-beta.1");

  test("a stable release counts from the previous stable release, past its betas", () => {
    assert.equal(previousRelease("1.2.0", history), "v1.1.0");
  });

  test("a beta counts from the release just before it, beta or not", () => {
    assert.equal(previousRelease("1.2.0-beta.2", history), "v1.2.0-beta.1");
    assert.equal(previousRelease("1.1.0-beta.1", history), "v1.0.0");
  });

  test("the first release has none", () => {
    assert.equal(previousRelease("1.0.0", []), null);
  });

  test("ignores tags that are not versions", () => {
    assert.equal(previousRelease("1.0.1", ["v1.0.0", "vnext", "nightly"]), "v1.0.0");
  });
});

describe("imageTags", () => {
  test("a stable release: the version, its minor line and latest", () => {
    assert.deepEqual(imageTags("1.2.0", tags("1.1.0", "1.2.0-beta.1"), IMAGE), [
      `${IMAGE}:1.2.0`,
      `${IMAGE}:1.2`,
      `${IMAGE}:latest`,
    ]);
  });

  test("a beta: the version and beta, never latest", () => {
    assert.deepEqual(imageTags("1.3.0-beta.1", tags("1.2.0"), IMAGE), [
      `${IMAGE}:1.3.0-beta.1`,
      `${IMAGE}:beta`,
    ]);
  });

  test("the tag being released does not count against itself", () => {
    assert.deepEqual(imageTags("1.2.0", tags("1.2.0"), IMAGE), [
      `${IMAGE}:1.2.0`,
      `${IMAGE}:1.2`,
      `${IMAGE}:latest`,
    ]);
  });

  test("a fix for an older line keeps latest where it is", () => {
    assert.deepEqual(imageTags("1.1.4", tags("1.1.3", "1.2.0"), IMAGE), [
      `${IMAGE}:1.1.4`,
      `${IMAGE}:1.1`,
    ]);
  });

  test("an older beta does not take beta back", () => {
    assert.deepEqual(imageTags("1.3.0-beta.1", tags("1.3.0-beta.2"), IMAGE), [
      `${IMAGE}:1.3.0-beta.1`,
    ]);
    assert.deepEqual(imageTags("1.3.0-beta.3", tags("1.3.0"), IMAGE), [`${IMAGE}:1.3.0-beta.3`]);
  });

  test("refuses a version of another form", () => {
    assert.throws(() => imageTags("1.3.0-rc.1", [], IMAGE));
  });
});

describe("latestStable", () => {
  test("the highest stable version, this one included", () => {
    assert.equal(latestStable("1.2.0", tags("1.1.0", "1.3.0-beta.1")), "v1.2.0");
    assert.equal(latestStable("1.1.4", tags("1.2.0")), "v1.2.0");
    assert.equal(latestStable("1.0.0-beta.1", []), null);
  });
});

describe("migrations in the notes", () => {
  test("one entry per new migration folder", () => {
    const added = [
      "apps/server/migrations/app/20261201120000_lists/migration.sql",
      "apps/server/migrations/app/20261201120000_lists/snapshot.json",
      "apps/server/migrations/catalog/20261202080000_people/migration.sql",
      "apps/server/src/db/schema/app.ts",
    ];
    assert.deepEqual(newMigrations(added), [
      "app/20261201120000_lists",
      "catalog/20261202080000_people",
    ]);
  });

  test("a warning only when there is one", () => {
    assert.equal(migrationNotice([]), "");
    const notice = migrationNotice(["app/20261201120000_lists"]);
    assert.match(notice, /^> \[!IMPORTANT\]/);
    assert.match(notice, /1 new migration: `app\/20261201120000_lists`/);
    assert.match(migrationNotice(["a/1", "b/2"]), /2 new migrations/);
  });
});

describe("pinInstaller", () => {
  test("moves the installer and checksum links to the given release", () => {
    const text =
      "curl https://github.com/dimfall/dimfall/releases/download/v1.0.0-beta.5/proxmox.sh\n" +
      "curl https://github.com/dimfall/dimfall/releases/download/v1.0.0-beta.5/SHA256SUMS\n" +
      "RELEASE_URL=https://github.com/dimfall/dimfall/releases/download/v1.3.0-beta.1/dimfall.tar.gz";
    const out = pinInstaller(text, "1.0.0-beta.6");
    assert.match(out, /v1\.0\.0-beta\.6\/proxmox\.sh/);
    assert.match(out, /v1\.0\.0-beta\.6\/SHA256SUMS/);
    assert.match(out, /v1\.3\.0-beta\.1\/dimfall\.tar\.gz/);
  });

  test("keeps the owner and repository it finds", () => {
    const out = pinInstaller(
      "https://github.com/someone/fork/releases/download/v1.0.0-beta.5/proxmox.sh",
      "1.0.0-beta.6",
    );
    assert.equal(out, "https://github.com/someone/fork/releases/download/v1.0.0-beta.6/proxmox.sh");
  });
});
