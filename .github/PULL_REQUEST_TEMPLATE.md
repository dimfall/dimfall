## What this changes

<!-- What and why, in a few sentences. Link the issue: "Closes #123". -->

## How it was checked

- [ ] `pnpm lint`, `pnpm typecheck` and `pnpm test` pass
- [ ] Tests added or updated for what changed
- [ ] After a route change: `pnpm gen:api`, and the regenerated client is committed
- [ ] After a schema change: a new, additive migration from `pnpm db:generate`
- [ ] UI: every state (loading, empty, error, offline), keyboard and screen reader, reduced motion,
      phone and desktop; new strings go through i18n
- [ ] Docs updated where a statement changed (an ADR for a decision)
- [ ] Every commit is signed off (`git commit -s`, see CONTRIBUTING.md)

## Screenshots or a short video (UI changes)
