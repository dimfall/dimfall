# Design

UI/UX and motion are core requirements. The design system and all v1 screens were designed and
approved before any screen was built; the design tokens in [`tokens/`](tokens/README.md) are now
the reference for new work.


## Process

Visual work (one direction, then components, wireframes and mockups) was done in a design tool,
with one direction developed rather than several (decided 2026-10-10). The repository is the
source of truth: tokens live in [`tokens/`](tokens/README.md), the brand in
[`brand/`](brand/README.md). Motion prototypes were HTML files, so they could be tried on a real
phone; motion in the app comes from the motion tokens.

| Step | Output |
| --- | --- |
| 1. References | Inspiration, annotated: what we take, and why |
| 2. Direction | One visual direction (colour, type, poster treatment), refined until approved |
| 3. Tokens | Colour (dark first), type scale, spacing, radius, elevation, motion: [`tokens/`](tokens/README.md) |
| 3b. Motion | Motion specs per component and key moment, and HTML prototypes of the key moments |
| 4. Components | Poster card, episode row (incl. spoiler state), mark button, rating control, reaction picker, stat tile, sheet, toast with undo, empty states |
| 5. Wireframes | Low-fidelity flows, the five key screens first |
| 6. Mockups | High-fidelity phone designs, then tablet and desktop |
| 7. Review and test | Approved designs, a usability test with 5 people |
| 8. Handoff | Specs that `apps/web` implements; the tokens become the Tailwind theme |

## Status

All v1 screens (waves A, B and C) were designed on phone and desktop, with the Dimfall logo and
its motion. Every board has the screen states (loading, empty, error, offline, plus
screen-specific ones), a reduced-motion variant, and, where public-instance and self-hosted
differ, both variants. The app is built from these designs.

| Wave | Screens |
| --- | --- |
| A | Up Next, title page, season and episodes, finished moment, calendar, statistics |
| B | Film, episode, mark options, rating and review, search, discover, browse, person, collection, library (watched and titles), lists, profile, year in review, new episodes, friends, notifications, watched-together request |
| C | Setup wizard, sign-in, welcome and sign-up, onboarding, user switcher, server picker (phone only), public pages, banners; settings, integrations and unmatched queue, import, export and delete, account and support, users, system, about |

**Still open:**
- Concept-level screens for widgets (after v1).
- The usability test with five people, then fixes. Watch whether people can tell the
  Watched diary (what I watched and when) from My titles (what I follow, with its status), the
  two sides of the Library screen.

## The five key screens (designed first)

1. **Up Next** (home): next episode per series, one-tap marking, Start watching row.
2. **Title page**: backdrop, poster, where to watch, ratings, seasons.
3. **Episode list per season**: spoiler shield, marking, ratings and reactions.
4. **Calendar**: upcoming episodes and premieres, countdowns.
5. **Statistics**: totals, heatmap, top lists, year in review card.

Plus two moments: marking an episode (animation and haptic), and finishing a season.

## Principles

The poster is the interface, colour comes
from the content, one thumb and one tap, delight where it matters, calm by default, spoiler-safe,
personal over generic.

## Notes

- The name, logo and brand identity: [`brand/README.md`](brand/README.md).

