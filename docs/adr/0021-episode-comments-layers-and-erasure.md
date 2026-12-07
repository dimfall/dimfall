# 21. Episode comments: three layers, and erasure instead of anonymising

- Status: accepted
- Date: 2026-11-13

## Context

Discussions per episode make a tracker feel alive, but they need moderation, and a thread is only
worth reading when enough people write in it. A single public instance
has few people at first, so a shared community over all installations was proposed. That collides
with three existing rules: no federation between instances, no outgoing calls beyond
the fixed list (no telemetry), and moderation that would become the project's own burden
instead of the operator's.

## Decision

Comments are built in layers that stand alone:

- **A. Friends.** Comments per episode visible to friends only, in both modes. On a public
  instance friends are people accepted by both sides, so there is nothing public to moderate. On a
  self-hosted instance, where everyone is connected by default, the audience is the
  instance and its admin is the moderator; the "everyone connected" setting decides who sees what.
  Built.
- **B. Public, public instances only.** Per-episode threads for the accounts of a public instance, with
  reading behind the spoiler shield and writing after marking the episode watched, with reporting,
  rate limits and an operator moderation queue. It starts
  invite-only until there are enough people.
- **C. Across instances** (a self-hosted opt-in, or federation) is **postponed, not rejected**. It
  stays on the list to revisit much later. To keep it open, B's data uses instance-independent
  identifiers: the TMDB title and episode IDs plus a stable comment ID. ActivityPub is an option
  for C then, not an assumption now.

**Erasure.** When a person deletes their account (public instance: after the 14 days of grace; self-hosted:
at once, see engineering §3.1) or one comment, the comment's text and author are erased; they
are not kept anonymously.
- A comment without replies is removed.
- A comment with replies stays as an empty "removed" placeholder, so the replies keep their context.
- There is no "keep my comments anonymously" option in v1.

## Reasoning

- Comment text is personal data. It can name people, give details and be recognised by style, so
  removing only the author link is not reliably anonymisation under the GDPR.
- The product promise is that your data is yours: export and delete work for everything, comments
  included.
- A placeholder keeps threads readable without keeping anything of the person.
- Layers A and B give value without touching federation or telemetry; C stays possible because the
  IDs do not depend on an instance.

## Consequences

- A comment table with the identifiers above, an author, a spoiler flag, a deletion state
  (`removed`) and the usual change sequence for sync; the account export includes a person's comments.
- Account deletion gains a step that erases comments as above.
- Layer B needed a design before code: data model, reporting and the operator queue, abuse limits,
  a GDPR and DSA check, and the UX in the episode sheet. It is designed in
  [ADR 0022](0022-public-episode-threads.md) and built (engineering §14); only the legal read
  before switching it on is open.
- Layer A was built first, because it needs no moderation.
