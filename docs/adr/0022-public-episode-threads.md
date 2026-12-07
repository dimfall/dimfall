# 22. Public episode threads: posting, reporting and moderation

- Status: accepted (2026-11-13); slices B1 to B4 are built (engineering §14). The legal read of §6 is a condition for turning the switch on, not for building
- Date: 2026-11-13

## Context

[ADR 0021](0021-episode-comments-layers-and-erasure.md) decided three layers of comments. Layer A
(friends) is built. This ADR designs layer B (built since): threads per episode (and per film) that every account
of a **public instance** can read (behind each person's spoiler shield) and write (after marking it as watched). It is the first place where
strangers write in front of each other, so it needs reporting, moderation, limits against abuse and
a clear line on privacy and legal duties. Layer C (across instances) stays postponed.

A public instance starts with a single operator, so
the design must work with little daily effort: few moving parts, safe defaults, and a queue that is
empty most days.

Constraints that already hold: nothing public to anyone who is not signed in; no telemetry; no
third parties; `MODE` branches only at the edges listed in the brief (§1.1), and public threads are
one of them (the row was added with ADR 0021).

## Decision

### 1. Who can read and write

- **Switch, off at launch.** An instance setting `publicComments` (`off` | `on`), set on the
  operator page, public instances only. Off: no "Everyone" view exists in the app and the API refuses
  `scope=public`. This is the invite-only start: the operator turns it
  on when enough people are there for threads to feel alive.
- **Watched first, for writing.** You write a public comment on an episode only after you marked it
  as watched (a film: after you marked it). That keeps drive-by spam off threads of things nobody
  watched, and means everyone writing has seen what they write about. Reading follows the
  spoiler shield the person already chose: with the shield on, comments on something unwatched sit
  behind the veil, as in layer A; with it off, they are open. The veil also covers comments the
  writer marked as spoilers.
- **A short earning period.** To write publicly an account must be at least 7 days old and have a
  confirmed e-mail address (sign-up already requires it on a public instance). Reading has no age limit.
- **Signed-in accounts of this service only.** No public web pages for comments, no search-engine
  indexing, no API access without a session.

### 2. Data

The `comments` table of layer A gains columns; a public comment is a comment with `scope = public`.

| Column | Meaning |
| --- | --- |
| `scope` | `friends` (layer A) or `public` (layer B); a comment never changes scope |
| `state` | `visible`, `hidden` (by a moderator or by the report threshold, reversible), `removed` (erased as in ADR 0021) |
| `hidden_reason` | The reason code shown to the author when a moderator hid it (null for an automatic hide) |
| `hidden_at` | When it was hidden |
| `hidden_by` | `auto` (the report threshold) or `moderator` |

Identifiers are the ones ADR 0021 requires for layer C: the TMDB title and episode ID in `target`
and the comment's UUIDv7. Public comments carry no instance-specific key besides that.

New tables:

- `comment_reports`: `id`, `comment_id`, `reporter_id`, `reason` (`spam` | `abuse` | `spoiler` |
  `illegal` | `other`), `note` (at most 500 characters), `created_at`, `status` (`open` |
  `actioned` | `dismissed`), `handled_at`. One open report per reporter per comment. `reporter_id`
  is set to null when the reporter's account goes, and by the hourly job 6 months after
  `handled_at`; the row then stays without a reporter, so the reasons can still be counted.
- `moderation_actions`: an append-only log: `id`, `at`, `actor_id`, `action` (`hide` | `restore` |
  `remove` | `dismiss` | `warn` | `comment_ban` | `lift_ban`), `comment_id` or `user_id`, `reason`.
  `actor_id` and `user_id` are set to null when that account is erased; the rows stay as codes.
- `comment_bans`: `user_id`, `until`, `reason`; erased with the account. A person under a ban can
  still read.
- `comment_blocks`: `blocker_id`, `blocked_id`; erased with either account. I never see the public
  comments of someone I blocked, and they do not know.

### 3. Abuse limits

- At most 10 public comments an hour and 3 a minute per account. The 30 an hour of layer A cover
  all comments together (any scope), so the public cap sits inside it; counting per scope is a
  small change.
- Public comments may not contain links (anything that looks like `http://`, `https://` or
  `www.`). The composer says why. This removes most spam for the price of a rule that is easy to
  explain.
- Length 1 to 2 000 characters, one level of replies, as in layer A.
- The sign-up limits already in place (per address, the account cap) apply unchanged.

### 4. Reporting and the queue

- Every public comment has a "Report" action (not on my own). It asks for a reason and an optional
  note, then says thanks and nothing more; the reporter never learns what happened, so a report
  cannot be used to pressure a moderator or to harass.
- **Automatic hiding.** When three different accounts older than 7 days report a comment, it
  becomes `hidden` until the operator has looked. This is reversible and protects the thread while
  the operator is away. Reports from newer accounts are kept but do not count towards the three.
- **The queue** is a section of the operator page: open reports
  grouped per comment, oldest first, with the comment, its thread around it, the reasons and how
  many people reported. Actions: *Dismiss* (nothing wrong), *Hide* with a reason, *Restore*, *Remove* (erase it
  as in ADR 0021), *Warn the author*, *Ban from commenting* for 1, 7 or 30 days or without end, and
  a link to the account list for the existing block of an account.
- Every action is written to `moderation_actions`. The log holds codes and IDs, not comment texts.
- The queue is empty most days; the operator page shows a count, and a badge in the app shell
  appears for the operator only.

### 5. What the author is told

When a comment is hidden, removed by a moderator, or a ban begins, the author gets a notification
in the app (and the e-mail they already receive account mails on) with: what was done, which reason
code, and how to object. An **automatic hide** shows the author only "under review", with no reason, and stays until the
operator decides; it is never erased unreviewed. A **moderator's hide** shows the reason, and the
comment's text stays visible to its author, marked "hidden", for 30 days so they can understand and
object; after that it is erased. The notice with the reason (the statement of reasons) is sent when
a moderator acts, not at an automatic hide.

**Objecting:** in v1 by e-mail to the contact address in the legal details (public instance). The operator
answers, and a reversal is one *Restore* in the queue. An in-app form can follow.

### 6. Privacy and legal

This section is a design input, not legal advice; it gets a legal read before launch.

- **GDPR.** A public comment shows the writer's username and photo (not the display name) to other accounts of the
  service; the privacy policy says so. The erasure rules of ADR 0021 apply (comment gone, or an
  empty placeholder if it has replies). Reports keep the reporter's ID for 6 months after the
  report is handled, then the ID is erased and the report stays without a reporter (§2). The
  moderation log holds no comment text. The text of a comment a moderator hid is erased after 30
  days (§5); an automatically hidden one waits for the operator's decision.
- **EU Digital Services Act.** A service that stores what its users write is a hosting service.
  Things to cover, to be checked against what applies to a service of this size: a way for anyone to
  report illegal content with enough detail (the report form), acting on it without undue delay, a
  statement of reasons to the author when content is removed or restricted (§5), a single contact
  point, and terms that explain the moderation rules. The obligations of online platforms may not
  apply to a micro or small enterprise; that is exactly what the legal read confirms or not.
- **Terms and rules.** The terms of service (public instance) get a section on public comments, and a short
  "community rules" page (respect, no spoilers without the mark, no spam, no illegal content) is
  linked from the composer and from the report form.
- **Backups.** Erased comments leave the operator's backups as they age out, as for any
  other data.

### 7. In the app

- The episode sheet and the film page get a switch **Friends | Everyone**. "Everyone" exists only
  on a public instance with `publicComments` on. Until the episode is marked it can be read
  (behind the veil if the shield is on) and the composer says "Mark it as watched to join in".
- Public comments show the writer's username and photo, never the display name. A "…" menu on someone else's comment offers
  *Report* and *Block this person*. On my own it offers *Remove*.
- A hidden comment of mine shows to me as "Hidden by a moderator: <reason>. Questions? <contact>",
  with a link to the rules.
- The composer states the rules in one line and links to the rules page.
- All motion, spoiler and state rules of the design system apply: skeletons, an empty state, an
  error state, reduced motion.

### 8. API (sketch)

- `GET /comments/{target}?scope=friends|public` (`public`: public instances only, switched on)
- `POST /comments` with `scope` (`public`: public instances only, switched on, the episode marked as watched,
  the account old enough, no links); `DELETE /comments/{id}`
- `POST /comments/{id}/report`
- `POST /comment-blocks`, `DELETE /comment-blocks/{userId}`
- Operator only: `GET /admin/reports`, `POST /admin/reports/{id}/action`, `GET/PUT
  /admin/comments/settings` (the switch)

### 9. Slices

1. **B1, public scope.** Schema, `publicComments` setting, watched-first rule, limits, the link
   rule, the Everyone view. Public instance, switch off by default.
2. **B2, reports and the queue.** Report form, `comment_reports`, the operator queue, actions, the
   log, notifications to the author.
3. **B3, automatic hiding, blocks and bans.**
4. **B4, legal and rules.** The community rules page, terms and privacy text, the contact point,
   after the legal read.
5. **B5, launch checklist entry:** switch on only after B1 to B4 and when there are enough people.

## Reasoning

- *Watched first for writing* is cheap and strong: it needs no list of banned words, means writers
  have seen the episode, and filters out most drive-by strangers. Reading is left to the spoiler
  shield, which people already set; a second, stricter rule for reading would fight with it.
- *No links* and the account age solve most spam without a moderator in the loop.
- *The three-reports rule* means a single person cannot be everywhere at once, yet nothing is
  deleted: an automatic hide is reversible and lasts until the operator decides.
- *Silent reporting* and *blocks* give people tools without giving them each other's information.
- *A log of codes, no texts* keeps the moderation record small and useful without turning it into a
  second copy of what people wrote.
- One reusable table keeps layers A and B one code path; `scope` and `state` are the only fork.

## Consequences

- The `comments` table gets `scope`, `state`, `hidden_reason`, `hidden_at`, `hidden_by`; four new
  tables. Migrations stay additive. The deletion test (engineering §3.1) learns the rule for the new
  tables: no row keeps an account's ID, and the only rows without an author are the placeholders of
  ADR 0021 and the codes-only rows of the moderation log and the reports.
- The operator page gains a queue and the switch; the shell shows the operator a badge.
- A reporting and moderation workload for the operator, kept low by the defaults above, and a
  need for someone to cover when the operator is away (decided below: the automatic hiding for now).
- Legal texts and a legal read are on the critical path of B4.

## Decisions on the open questions (2026-11-13)

1. **Watched first** applies to writing; reading follows the spoiler shield (§1).
2. **Appeals by e-mail** in v1; an in-app form can follow.
3. **Absence:** the automatic hiding is enough for now; a second moderator role waits for real
   volume.
4. **Public identity:** the username and the photo, never the display name.
5. **Legal read:** before the switch is turned on, not before building; B1 to B3 can be built and
   tested meanwhile.
