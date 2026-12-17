---

title: Make Jellyfin match
description: The Dimfall theme for Jellyfin gives Jellyfin's web client Dimfall's colours, type and motion.
sidebar:
order: 2.5
---

The **Dimfall theme for Jellyfin** dresses Jellyfin's web client in Dimfall's look: the same
graphite, the same amber for progress and what is watched, the same titles and calm motion. It is
custom CSS, so there is nothing to install, and it is optional: Dimfall works the same with or
without it.

It is a separate project with its own repository,
[dimfall-jellyfin-theme](https://github.com/dimfall/dimfall-jellyfin-theme), under the MIT license.
It is not made or endorsed by Jellyfin.

## Install it

1. In Jellyfin, as an administrator, open **Dashboard → Branding** (Jellyfin 10.11 and 12) or
   **Dashboard → General** (10.10).
2. In **Custom CSS code**, paste this line and save:

   ```css
   @import url("https://dimfall.github.io/dimfall-jellyfin-theme/dist/dimfall.min.css");
   ```

3. Reload Jellyfin in the browser.

This line always gives the newest release; a new one arrives by itself within about ten minutes.
To pin a version instead, so the theme only changes when you change the number, use
`@import url("https://cdn.jsdelivr.net/gh/dimfall/dimfall-jellyfin-theme@0.1.1/dist/dimfall.min.css");`.
Pin when you set colours of your own: a major version may rename one. The theme's README lists the
newest version, the add-ons, the colours you can change
and how to serve it from your own network instead of a CDN.

## What it changes

| Where            | What you see                                                                                                                                                                           |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Everywhere       | Dimfall's graphite surfaces, Bricolage Grotesque titles and Atkinson Hyperlegible Next text; a glass header that lets the page show through, blurred                                   |
| Posters          | Rounded corners, an amber progress bar and an amber watched badge; about the same size in every row, and every row ends on a whole poster                                              |
| Title pages      | The backdrop runs under the header and dims into the page; the poster beside the title logo (or a large title), the genres as chips and Play as an amber pill that says Play or Resume |
| Seasons          | The episodes as a grid of stills on a computer or tablet, with the watched check, runtime and the start of the story; a list on phones                                                 |
| Home             | A faint warm glow at the top, the libraries as short banners (their names not repeated under pictures that show them) and Continue Watching as one larger rail                         |
| Sign-in          | People as round faces under a warm glow, signing in on a single card                                                                                                                   |
| Player           | Soft scrims, a rounded amber scrubber with the chapters marked, an amber Play/Pause, glass menus, and Skip Intro and Up Next as glass cards                                            |
| TV layout        | The focused poster grows with a thick amber ring, focused buttons fill amber, and the bars are solid                                                                                   |
| Plugins          | Media Bar, Jellyfin Enhanced and Home Screen Sections in the same colours and buttons; Intro Skipper's Skip button too                                                                 |
| Menus, dashboard | The same colours (from Jellyfin 10.11 the dashboard keeps its own look: it loads no custom CSS)                                                                                        |

Every control keeps a visible focus ring, text meets AA contrast, and with reduced motion on in
your system nothing moves.

## Versions

It is tested on Jellyfin 10.10, 10.11 and 12 with every change; see the
[theme's README](https://github.com/dimfall/dimfall/blob/main/themes/jellyfin/README.md) for the exact
versions.
