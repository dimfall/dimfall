# Contributing

Thank you for wanting to help. This page says how to get the project running, what we care
about, and how a change gets in.

## Getting started

Follow [`docs/running-locally.md`](docs/running-locally.md): Node 24, pnpm, `pnpm install`, then

```bash
pnpm lint && pnpm typecheck && pnpm test
```

A TMDB key is only needed when you want real titles; the tests never call TMDB.

| Command                                      | What it does                                                                                                            |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` | Biome, TypeScript, Vitest across all packages (and `node --test` for `scripts/`)                                        |
| `pnpm arch`                                  | Architecture rules: package boundaries, no native modules                                                               |
| `pnpm gen:api`                               | Regenerate the OpenAPI spec and the typed client after a route change (CI checks it with `pnpm check:api`)              |
| `pnpm gen:tokens`                            | Regenerate the theme from `design/tokens` after a token change (CI checks it with `pnpm check:tokens`)                  |
| `pnpm theme:build`                           | Rebuild the Jellyfin theme (`themes/jellyfin`) after changing its CSS or a token (CI checks it with `pnpm theme:check`) |
| `pnpm db:generate`                           | A new database migration from the schema (additive only)                                                                |
| `pnpm e2e`                                   | The release build, then the Playwright journeys with an accessibility check                                             |

## Where to start

Issues labelled `good first issue` are small and well described; `help wanted` ones are open for
anyone. Questions go to Discussions rather than issues ([`SUPPORT.md`](SUPPORT.md)). Translations
are welcome too: every string lives in `apps/web/messages/`.

## Before you start on something big

Open an issue first and say what you want to change and why. Some things are settled on purpose,
and it saves you work to know before you start:

- **Standalone first.** Every feature works without any integration; integrations only fill in
  what a person could enter by hand.
- **Two modes, one app.** The same app runs self-hosted and as a public instance (`MODE=public`).
  Only a short list of edges may differ between them.
- **No native modules in the server**, so it runs anywhere Node runs ([ADR 0003](docs/adr/0003-sqlite-single-process.md)).
- **No telemetry, no ads, nothing behind a paywall.**
- **UI and motion are part of the product**, not polish: colours, spacing and motion come from the
  design tokens, only `transform` and `opacity` animate, and reduced motion is always respected.
- **Every string goes through i18n**, and every screen has its loading, empty, error and offline
  state.

Technical decisions are written down in [`docs/adr/`](docs/adr/README.md). A change that goes against one of them starts
with a discussion, not a pull request.

## Making a change

- Keep a pull request to one thing. Small, focused commits whose message says **what** changes.
  The pull request's title is a plain sentence too: it becomes the line in the release notes.
- Add or update tests with the change: Vitest for logic and screens, Playwright for journeys.
- Migrations only add; a migration that is already in a release is never edited.
- After a route change, run `pnpm gen:api`; after a design token change, `pnpm gen:tokens` and
  `pnpm theme:build`.
  Commit what they regenerate.
- CI must be green: lint, typecheck, tests, architecture rules, the build with its size budget, and
  the end-to-end journeys.

## License and sign-off

The project is licensed under the GNU Affero General Public License v3.0 or later, with an
additional permission for app-store distribution (`LICENSE`, `LICENSE-EXCEPTION.md`). You keep the
copyright of what you contribute, and contribute it under the same terms, the additional permission
included: by contributing, you grant that permission for your contribution too. This holds for
code, translations, documentation and artwork alike. The one exception is the
Jellyfin theme in `themes/jellyfin/`, which is under the MIT license (its own `LICENSE`):
contributions there are MIT.

Every commit carries a sign-off under the [Developer Certificate of Origin](https://developercertificate.org/):
you confirm you have the right to submit it. `git commit -s` adds the line
`Signed-off-by: Your Name <you@example.com>`, with the e-mail address the commit is made with.
The `dco` check on every pull request looks for it; `git rebase --signoff main` adds it to
commits you already made.

## Reporting a security problem

Not in a public issue: see [`SECURITY.md`](SECURITY.md).

## Behaviour

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
