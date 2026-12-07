# 6. Adapters → inbox → matcher → events

- Status: accepted
- Date: 2026-10-07

## Context

Viewings come from webhooks, polling and file imports, in different formats, with different ID
coverage and precision. Many integrations will be added over time, some by the community.

## Decision

Every source is an **adapter** that only turns input into normalised `PlaybackEvent`s. The rest is
shared:

1. The raw input is stored as an `InboundEvent`, idempotent on `source_ref`.
2. It is normalised to a `PlaybackEvent`.
3. The **matcher** resolves it: a remembered `ExternalMapping` first, then provider IDs, then title +
   year (+ S/E). Fuzzy matches below a threshold go to `UnmatchedItem`.
4. **Dedup**: the same `source_ref`, or the same user + item within 6 hours.
5. A `WatchEvent` is written.

The adapter contract: `discover()`, `import_history(since)`, `poll(since)`,
`handle_webhook(payload)`, `write_back(event)` (optional), and `health()`.

## Reasoning

One matcher and one dedup policy means consistent behaviour. Storing raw input makes it possible to
replay after a matcher fix. A small contract keeps community adapters easy to review.

## Consequences

- Each adapter has fixture tests built from real, anonymised payloads.
- The UI shows integration health and the Unmatched queue.
- A generic webhook endpoint that accepts our own `PlaybackEvent` JSON directly is planned (not built
  yet) as the integration point for a browser extension, scripts and anything else.
