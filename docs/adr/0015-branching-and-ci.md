# 15. Branching and CI: pull requests into `main`, GitHub Actions, Linux is authoritative

- Status: accepted
- Date: 2026-10-09 (revised 2026-12-26: Dependabot for security updates only; revised 2026-11-27: the public repository's settings and extra workflows; page budgets measured by hand, not by Lighthouse CI; releases drafted by hand from a workflow and built when published, release-please dropped; the LXC install test and the upgrade test built, and run on every pull request, since together they take a few minutes beside the e2e job)

## Context

CI checks are mentioned in many places: the budgets, the derived-table consistency
test (ADR 0004), the license check (ADR 0001), the LXC install test (ADR 0011) and the upgrade
test. They need one home, with a clear answer to what runs when. Developer machines differ
(Windows application-control policies, for example, can block native toolchain binaries), so
local results are not a reliable gate.

## Decision

**Branching**
- Short-lived branches and pull requests into `main`. CI must be green before a merge.
- `main` is always releasable. A release is a version tag on `main`: `vX.Y.Z`, or `vX.Y.Z-beta.N`
  for a beta, published as a pre-release.

**Releases** (decided 2026-11-27). The maintainers decide when to release and which version it is;
no tool derives it from commit messages.

1. Run the **Prepare release** workflow with the version (`gh workflow run prepare-release.yml -f
   version=1.2.0`) on `main`. It takes the newest commit on `main`, refuses when CI did not pass on it or the
   version is not new and higher than the releases before it, writes the notes (`scripts/release.mjs`)
   and creates a **draft** release. Nothing is public yet and no tag exists.
2. Read the draft and edit the notes if needed. The notes are the pull requests since the previous
   release, grouped by label (`.github/release.yml`), with a warning on top when the release adds
   folders under `apps/server/migrations/` (found from the git history, so a missing `migration`
   label does not hide it).
3. Publish it. That creates the tag, and the **Release** workflow builds and publishes from the
   tagged commit ([engineering §9](../engineering.md#9-releases)).

The version lives in the tag only. The Release workflow stamps it into the build, and nothing is
committed for a release: `main`'s ruleset has no bypass, so a version bump would need its own pull
request every time. The GitHub releases are the changelog; there is no `CHANGELOG.md` for the app (the Jellyfin
theme has its own version and `CHANGELOG.md`, [engineering §15](../engineering.md#15-the-jellyfin-theme)).
Release-please is dropped: it reads Conventional Commits, and the commit messages and pull request
titles here are plain sentences that say what changes.

**GitHub Actions workflows**

| Trigger | Jobs |
| --- | --- |
| Pull request | Lint (Biome), typecheck, unit and integration tests (Vitest, and `node --test` for the release script), generated API spec and client up to date ([ADR 0014](0014-api-conventions.md)), build, the workflows checked with actionlint, e2e smoke test (Playwright), the Docker image built and started on an empty volume, from source and from a prebuilt release directory, `shellcheck` of the installer and a test of its host step with fake Proxmox tools, the LXC install test in a Debian 13 container with an update and a rollback ([ADR 0011](0011-distribution-docker-and-proxmox.md)), the upgrade test from the previous release on seeded data ([engineering §5](../engineering.md#5-testing)), license check of dependencies ([ADR 0001](0001-open-source-agpl-monorepo.md)), visual regression snapshots (not in CI yet), automated accessibility checks (axe, [engineering §5](../engineering.md#5-testing)), the Jellyfin theme up to date with the tokens and tested against Jellyfin 10.10, 10.11 and 12 (job `jellyfin-theme`, [engineering §15](../engineering.md#15-the-jellyfin-theme)) |
| Push to `main` | Everything above, plus the full e2e suite, the budgets (API timing on seeded data and the initial JS budget; page metrics are measured by hand before a release, [engineering §5](../engineering.md#5-testing)) |
| Release published | Release: checks that CI passed on the tagged commit, builds the release once, attaches the assets, builds the multi-arch image (amd64, arm64) from the same files, starts it, pushes it to GHCR, and attests the provenance of both ([engineering §9](../engineering.md#9-releases)) |

- **Dependabot** proposes security updates only (revised 2026-12-26): one pull request per ecosystem, as
  soon as an advisory appears. The weekly version updates were more noise than help and are off;
  packages, actions and the Node base image are updated by hand before a release.
- **Actions are pinned by commit**, with the version as a comment, and every workflow's token is
  read-only unless a job asks for more. The repository settings enforce the pinning.

**Further workflows** (decided 2026-11-27):

| Workflow | Trigger | What it does |
| --- | --- | --- |
| DCO (`dco`) | Pull request | Every commit has a `Signed-off-by` line for its author ([ADR 0001](0001-open-source-agpl-monorepo.md)); bots are exempt |
| CodeQL | Pull request, push to `main`, weekly | Static analysis of the TypeScript and of the workflows |
| Scorecard | Push to `main`, weekly | OpenSSF Scorecard of the supply-chain practices |
| Prepare release (`prepare-release`) | By hand, with a version | Drafts a release with its notes (above) |
| Jellyfin theme (`jellyfin-theme`) | By hand, with a version | Publishes the Jellyfin theme to its own repository, `<owner>/dimfall-jellyfin-theme` ([engineering §15](../engineering.md#15-the-jellyfin-theme)) |
| Release (`release`) | A release is published | Builds and publishes it (the table above). Artifact attestations need a public repository on GitHub's free plans |

**Repository settings:**

- A ruleset on `main`: changes only through a pull request, the CI jobs `check`, `secrets`,
  `e2e`, `image`, `installer`, `upgrade` and `install` and the `dco` check required, no force
  push, no deletion (`upgrade` passes with a notice and tests nothing until the first release
  exists to upgrade from). No approving review is required (one maintainer cannot approve their own pull request); open review
  threads must be resolved. The `jellyfin-theme` job is not required: a new Jellyfin release can
  break the theme without blocking the app.
- A ruleset on version tags `v*`: a published version is never moved or deleted.
- Merging: merge commits (they keep a pull request's small commits) and squash (for a contribution
  whose history is not worth keeping); no rebase merges; branches deleted after merging.
- Secret scanning with push protection, Dependabot alerts and security updates, and private
  vulnerability reporting.
- **Linux CI is authoritative.** A change is done when CI passes, not when it passes on a
  developer's machine.

## Reasoning

- Pull requests into one always-releasable branch is the simplest flow that still keeps `main`
  safe; a `develop` branch adds merges without adding safety for a small team.
- The heavy jobs (full e2e, budgets) run on `main`, so pull requests stay fast, and a release is
  only drafted from a commit on `main` whose CI passed. The LXC install test and the upgrade test
  run on pull requests too: each takes a few minutes in parallel with the e2e job, and a broken
  migration or installer is cheaper to find before the merge than on `main`. The multi-arch
  image is built only for a release: the release is architecture-independent JavaScript, so the
  amd64 image that every pull request starts covers what can break.
- Releasing by hand fits one maintainer who writes plain-English commits and pull request titles:
  one workflow run and one click, a draft to read before anything is public, and no commit
  convention to keep. Release-please would need Conventional Commits (a commit-message check, and
  a style that says the kind of change rather than the change), or a release pull request per
  release that only bumps a number.
- One table in one ADR replaces CI notes spread over several documents.

## Consequences

- Other documents link here for CI instead of repeating the list. Which test layer runs where is
  detailed in [`engineering.md`](../engineering.md).
- The derived-table consistency test (ADR 0004) and the TMDB own-key fallback test (ADR 0005) are
  part of the integration tests.
- Branch protection on `main` is a ruleset that requires the pull-request checks, together with
  the other settings above.
- Release notes are written per pull request and collected in the draft: a label on the pull
  request puts it in a category of the generated notes (`.github/release.yml`); `migration` files
  it under database migrations, and the warning on top comes from the migration folders
  themselves. A pull request title is a plain sentence that reads well in the notes.
- `package.json` keeps version `0.0.0`; a build from source reports that, a release build its tag.
- The required checks are named after the CI jobs, so renaming a job means updating the ruleset.
