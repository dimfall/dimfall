# 16. UI foundation: shadcn/ui on React Aria, Tailwind v4, Motion, Lucide

- Status: accepted
- Date: 2026-10-10

## Context

The design system (tokens in `design/tokens/`, see `design/README.md`) is approved. The web app
(and later the Capacitor apps, ADR 0010) needs
accessible primitives for menus, dialogs, sheets, tabs and form controls, and date and calendar
controls that respect the user's locale and time zone (marking "watched on…", the calendar, iCal,
more languages after v1).

shadcn/ui copies components into the codebase, so the look is fully ours. Since 2026 it can sit on
three primitive libraries with the same component API: Radix UI, Base UI and React Aria.

## Decision

- **shadcn/ui** as the component starting point, restyled entirely with our tokens.
- **React Aria** (`react-aria-components`) as the primitive layer underneath (shadcn's `aria`
  base), including its date picker, calendar and date-range components.
- **Tailwind CSS v4**; the design tokens become the Tailwind theme as CSS variables with the same
  names.
- **Motion** (motion.dev) for springs, gestures and layout animations, loaded per route.
- **Lucide** icons, matching the system's 24px grid and 2px round strokes.
- Fonts (Bricolage Grotesque, Atkinson Hyperlegible Next) are self-hosted in the app bundle.

## Reasoning

- React Aria has the strongest accessibility and touch behaviour (press handling, focus
  management, screen-reader support), which matters for a phone-first app.
- Its date and calendar components are locale- and time-zone-aware; Base UI has none, and Radix
  would need a separate date library.
- Radix development has slowed; Base UI is lighter but lacks what we need most.
- All three expose the same shadcn component API, so this choice can be revisited without
  rewriting screens.

## Consequences

- React Aria is somewhat heavier than Radix or Base UI. Routes are code-split, and the 200 kB
  initial JS budget is checked in CI (ADR 0015).
- Every component's look comes from tokens only; shadcn's default theme
  is never used as is.
- Fonts are bundled, keeping the "no outgoing calls" promise.
- Library APIs are checked against their current documentation before use.
- Charts are drawn with visx ([ADR 0020](0020-charts-with-visx.md)).
