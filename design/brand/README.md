# Brand: Dimfall

**Status (2026-10-11):** name decided and logo
approved: the folded D.

## The name

*Dimfall*: the moment the house lights dim and the film is about to begin, built like "nightfall".
It joins two of the brand's themes, cinema and light and the evening at home, in one English word.
A brand of its own next to Jellyfin, Plex, Seerr and Immich, and not an "-arr" name (those are the
download tools).

### Checks (2026-10-10)

| Item | Result |
| --- | --- |
| Trademarks, TMview (all participating offices, incl. EUIPO, Benelux, USPTO) | No mark "Dimfall" in any class. Fuzzy matches only for unrelated goods (DIFFALL food in China, NIMFALL pharma in India, DIMALL retail in Latin America). |
| App Store | No app named Dimfall |
| Web | No product, app or project named Dimfall; nearest are the novel and the closed MMO "Darkfall" |
| Domains | `dimfall.com`, `dimfall.app`, `dimfall.io`, `getdimfall.com` free (RDAP) |
| GitHub | Organisation `dimfall` **claimed** on 2026-10-11; `dimfall-app` and `getdimfall` were free |

TMview is not an official register and this is not legal advice.

## The logo: the folded D

A white stem and an amber ribbon that forms the bowl of the D. At the top the ribbon comes a little
over the stem with a rounded end; at the bottom it folds over the full width of the stem, like a
curtain closing over the light: the house lights going down.

| File | Use |
| --- | --- |
| `dimfall-icon.svg` | App icon, rich, on the dark ground (square; each platform applies its own corner shape) |
| `dimfall-icon-maskable.svg` | PWA maskable and Android adaptive icon (mark at 76 %, inside the safe circle) |
| `dimfall-favicon.svg` | Favicon and small icons: flat mark on a rounded dark square |
| `dimfall-mark.svg` | Rich mark for dark backgrounds (64 px and up) |
| `dimfall-mark-light.svg` | Rich mark for light backgrounds |
| `dimfall-mark-flat.svg`, `dimfall-mark-flat-light.svg` | Flat mark, same shape without gradients, for 48 px and below |
| `dimfall-mark-mono.svg` | One colour (`currentColor`): notifications, print; small gaps keep the folds visible |
| `social-preview.svg`, `social-preview.png` | The repository's social preview (1280 × 640): the rich mark, the wordmark and the promise on the dark ground. The SVG embeds its two fonts; the PNG is rendered from it |

Rules:
- **Rich** (soft gradients, a light shadow above the bottom fold) from 64 px up: app icon, splash,
  website. **Flat** at 48 px and below: tabs, favicon, notifications.
- Colours follow the tokens: `ink` (stem), `accent` (ribbon), `ground` behind the icon. On light
  backgrounds the stem turns dark and the amber deepens.
- The logo is the one place where gradients are allowed; the interface itself stays flat.
- Wordmark: "Dimfall" in Bricolage Grotesque, weight 750, width 82, next to the mark; convert to
  outlines for final files.
- The SVG files above are the sources.

## Motion

Played on the splash screen and in the setup wizard (just under 1 s, transform and opacity only):

| Time | What moves |
| --- | --- |
| 0–250 ms | The white stem rises 8 px into place and fades in (`ease.enter`) |
| 100–700 ms | The amber ribbon swings in around the centre of the D, from −90° to a 3° overshoot and back to 0 (`ease.standard`, close to `spring.bouncy`) |
| 560–810 ms | The bottom fold closes over the stem from right to left (scaleX 0 → 1): the house lights go down |
| 700–950 ms | The word "Dimfall" fades in |

Reduced motion: everything appears with a 150 ms fade.

## Rejected: Velum

The first choice, Velum (Latin "curtain"), was dropped because of an existing EU mark in class 41
covering online and video entertainment and the publishing of reviews, too close to a film and
series tracker. The idea of a letter folding like fabric carried over to the D.
