# Changelog

Every release of the Dimfall theme for Jellyfin. Versions follow semantic versioning: a minor
version adds or restyles, a patch fixes, a major one changes a custom property or an add-on's name.

## 0.1.2 (2026-12-13)

- The player no longer lights up a wide film's black bars into pale bands while the controls
  show: the scrims at the top and the foot are black instead of the ground's grey, and the
  header's glass stays off the player.

## 0.1.1 (2026-12-07)

- The header has no bar or edge any more: at the top of a page it is only a shade from the top of
  the screen, so the home hero and backdrops run up to the edge; on scrolling, glass fades in
  behind the buttons and feathers out downward instead of ending on a line. Browsers without
  scroll timelines keep the glass; with reduced transparency and in the TV layout the solid bar
  stays.
- The audio, video and subtitle choices have room inside their fields.

## 0.1.0 (2026-12-07)

The first release.

- The whole web client in Dimfall's colours, type and motion: sign-in, home, libraries, title
  pages, menus and dialogs, the player's controls, settings, and the dashboard on Jellyfin 10.10.
- Bricolage Grotesque for titles and Atkinson Hyperlegible Next for text, served with the theme,
  with fallbacks shaped like them so nothing jumps while they load.
- Jellyfin's own logo (header, sign-in page, splash, drawers) in one colour, the text colour,
  instead of its purple gradient; it is recoloured, not replaced. The optional `amber-logo`
  add-on makes it amber, and `--df-logo` sets any colour.
- Amber for what matters now: progress, watched, the selected tab, the play button and focus.
- Title pages composed like Dimfall's own: the backdrop runs under the header and dims into the
  page, the poster lifts out of it beside the title logo (or a large title when there is none),
  genres and people as chips, and Play as an amber pill that says Play or Resume.
- A glass header and side drawer (the page shows through, blurred; solid where blur is not
  available or less transparency is asked for), and glass menus.
- Home under a faint warm glow, libraries as short banners (the name Jellyfin draws into the
  picture is not repeated under it), Continue Watching as one larger rail; the same glow on the
  sign-in page.
- Cards sized by the room each row has: a poster is about the same size on home, in a library,
  on a title page and in search, and every row ends on a whole card (three posters across on a
  phone, seven on a laptop, fewer and larger on a TV).
- A season's episodes as a grid of stills from 800 px wide, with the watched check, the runtime,
  the rating and two lines of the story; Jellyfin's list on phones.
- The player's controls redone: soft scrims instead of black bands, the title set like a title
  page's, a rounded amber scrubber with the chapters as gaps, an amber Play/Pause, glass menus,
  and Skip Intro and Up Next as glass cards.
- Jellyfin's TV layout: the focused poster grows and wears a thick amber ring, buttons and tabs
  fill amber, rows get an amber edge, and the bars are solid (no blur, which TVs are slow at).
- The Media Bar, Jellyfin Enhanced and Home Screen Sections plugins in the same colours, type and
  buttons; Intro Skipper's button is Jellyfin's own Skip button.
- A title without a backdrop (a collection, a person) starts right under the header.
- A visible focus ring for keyboard users, AA contrast for text, and no movement with reduced
  motion.
- Custom properties (`--df-…`) for the accent, the surfaces and the radii.
- Add-ons: `up-next.css` (marks Continue Watching and Next Up), `system-fonts.css` (no font
  downloads) and `library-names.css` (the library names under their pictures again).
- Tested on Jellyfin 10.10.7, 10.11.11 and 12.4.
