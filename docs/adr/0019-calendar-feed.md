# 19. The calendar feed: a private iCal link per person

- Status: accepted
- Date: 2026-10-18

## Context

The calendar is also offered as an iCal feed to subscribe in Google, Apple or Outlook calendars, and it fills the phone's calendar widget until native widgets exist. Calendar
apps fetch the feed on their own schedule and cannot send our session cookie, so the feed needs
another way to know whose calendar it is, without exposing more than it must.

## Decision

- The feed lives at `GET /ical/<token>.ics`, outside `/api/v1` and outside the session.
- The token is 32 random bytes (base64url), shown once when the person turns the feed on. Only its
  SHA-256 hash is stored, with the user and a created-at. Turning the feed off or asking for a new
  link deletes the old hash, so a leaked link stops working at once. One active link per person.
- The feed holds the next 90 days for the series and films I watch or want to watch: episodes and
  premieres, one event each. With a TVmaze airstamp the event has an exact UTC start and the
  episode runtime; without one it is an all-day event on the TMDB air date.
- It follows the spoiler shield like push (ADR 0018): with the shield on, the summary is
  "Series · S2E5"; with it off, the episode title is added. No description, no personal data.
- Responses carry `Cache-Control: private, max-age=3600`, the token is never logged (engineering
  §8), and a wrong token gets a plain 404.

## Reasoning

- A secret URL is the only thing every calendar app supports. Hashing the token means a copy of
  the database does not give out working links.
- 90 days keeps the feed small and fast while covering what a calendar view shows.

## Consequences

- Settings → Calendar link: turn on, copy, renew, turn off.
- The feed is the same in both modes; on a public instance it is
  rate-limited per address and per token.
- The service worker must not answer `/ical/` with the app shell (engineering §11).
