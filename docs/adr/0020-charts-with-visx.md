# 20. Charts with visx

- Status: accepted
- Date: 2026-10-25

## Context

Statistics, the year in review and the profile show charts: hours per month, viewings
per weekday and per hour, ratings, genres, the split between series and films, and a heatmap of
the year. They were drawn with plain `div`s: no axes, no gridlines, no values on hover, bars only.
They were too plain for an app that competes on its UI. The design
asks for bar and donut charts and a heatmap with an accessible table alternative, and
the numbers count up and the charts draw in on the first view.

The motion rules allow animating only `transform` and
`opacity`, with motion from tokens and a reduced-motion variant. The initial JS budget is 200 kB
gzip.

## Decision

Charts are drawn with **visx** (`@visx/shape`, `@visx/scale`, `@visx/curve`, `@visx/group`): SVG
primitives on d3, styled entirely with our tokens, in `apps/web/src/features/stats/charts.tsx`.
Their motion is our own CSS (transform and opacity, tokens), not a library's animation engine.
The heatmap stays a CSS grid of day cells: it has no scales or shapes for visx to add.

## Reasoning

| Option | Size (gzip) | Look | Motion |
| --- | --- | --- | --- |
| visx | The whole Statistics chunk, visx included, is 24 kB | Ours: low-level pieces, styled with the tokens | Ours (CSS transform and opacity) |
| Recharts | 100 kB or more | Its own defaults to undo | Animates widths, heights and paths |
| Nivo | Large | Its own theme | react-spring |
| Hand-written SVG | Smallest | Ours | Ours, but scales, curves and arcs written by hand |

visx gives d3's scales, curves and arcs without a chart theme or animation engine of its own, so
the charts look like Dimfall and follow the motion rules. It is plain JavaScript (ADR 0003 does not
apply to the web app, but nothing native is added) and supports React 19.

## Consequences

- visx loads only with the Statistics and Profile routes; the initial bundle is unchanged.
- Every chart, the heatmap included, has a table alternative for screen readers (engineering §10);
  the drawing is hidden from them.
- Chart motion: areas and bars grow from their baseline, ranked bars slide in, the ring turns into
  place, staggered by `duration.stagger`, on the first view only; reduced motion keeps the fades.
- Library APIs are checked against their current documentation before use, as for the rest of the UI
  foundation (ADR 0016).
