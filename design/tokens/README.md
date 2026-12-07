# Tokens

The app's design values (approved 2026-10-10).

| File | Holds |
| --- | --- |
| `tokens.json` | Colour (one dark theme since 2026-10-21), type, spacing, radius, shadow and size tokens, as JSON that `pnpm gen:tokens` turns into the theme |
| `motion.json` | Durations, easings, springs and the choreography of the key moments |

These files are the source of truth: change a token here, in the same commit as any code that
depends on it.

In `apps/web` these become the Tailwind v4 theme as CSS variables with the same names
([ADR 0016](../../docs/adr/0016-ui-foundation.md)). The docs site maps them onto Starlight (engineering §12),
and the Jellyfin theme (`themes/jellyfin`) turns them into `--df-` properties ([engineering §15](../../docs/engineering.md#15-the-jellyfin-theme)):
after a token change, run `pnpm gen:tokens` and `pnpm theme:build`.
