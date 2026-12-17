# Dimfall theme for Jellyfin

<p align="center">
  <img src="screenshots/readme/hero.jpg" width="100%" alt="A film's title page on a desktop and on a phone: the backdrop runs to the top and dims into the page, the poster beside the title logo, and an amber Resume pill">
</p>

Jellyfin in the look of [Dimfall](https://github.com/dimfall/dimfall), the film and series tracker. The
house lights go down on every title: its backdrop runs under the header and dims into the page,
the poster lifts out of it beside the title logo, and Play is one warm amber pill. Graphite
surfaces, condensed titles, an edgeless glass header and short, calm motion everywhere else.

It is custom CSS: one line in your server's settings, nothing to install, and your Jellyfin stays
fully usable with a keyboard, a remote or a screen reader.

> **Not an official Jellyfin project.** This theme is made by the Dimfall project and is not
> affiliated with or endorsed by Jellyfin. Jellyfin is a trademark of its owners.

<table>
  <tr>
    <td width="50%" align="center">
      <img src="screenshots/readme/home.jpg" alt="Home under a faint warm glow, the libraries as banners and Continue Watching as one larger rail"><br>
      <b>Home</b> · <sub>under a faint warm glow; libraries as banners</sub>
    </td>
    <td width="50%" align="center">
      <img src="screenshots/readme/series.jpg" alt="A series' title page with its seasons and Next Up"><br>
      <b>A series</b> · <sub>its seasons and Next Up</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="screenshots/readme/season.jpg" alt="A season with its episodes as a grid of stills"><br>
      <b>A season</b> · <sub>episodes as a grid of stills</sub>
    </td>
    <td width="50%" align="center">
      <img src="screenshots/readme/library.jpg" alt="A library of posters, seven across, with amber watched badges"><br>
      <b>A library</b> · <sub>posters with amber watched badges</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="screenshots/readme/player.jpg" alt="The player paused: soft scrims, an amber scrubber with chapter marks, an amber Play button and Skip Intro as a glass pill"><br>
      <b>The player</b> · <sub>an amber scrubber with chapter marks</sub>
    </td>
    <td width="50%" align="center">
      <img src="screenshots/readme/tv.jpg" alt="Jellyfin's TV layout: the focused poster grows with an amber ring"><br>
      <b>On a TV</b> · <sub>the focused poster grows with an amber ring</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="screenshots/readme/login.jpg" alt="Sign-in: people as round faces under a warm light"><br>
      <b>Sign-in</b> · <sub>people as round faces under a warm light</sub>
    </td>
    <td width="50%" align="center">
      <img src="screenshots/readme/title-page-10.10.jpg" alt="The title page on Jellyfin 10.10"><br>
      <b>Jellyfin 10.10</b> · <sub>the same composition on the older client</sub>
    </td>
  </tr>
</table>

<!-- The screenshots come from the CI job "jellyfin-theme" (Jellyfin 12.4 unless named), on a
     library of made-up titles whose posters, backdrops, logos and faces are generated from shapes
     and gradients: never real artwork. The pictures in screenshots/readme/ are composed from them
     by scripts/theme-showcase.mjs in the Dimfall repository. -->

## Install

In Jellyfin, as an administrator:

| Jellyfin     | Where                                      |
| ------------ | ------------------------------------------ |
| 10.11 and 12 | **Dashboard → Branding → Custom CSS code** |
| 10.10        | **Dashboard → General → Custom CSS code**  |

Paste this line and save:

```css
@import url("https://dimfall.github.io/dimfall-jellyfin-theme/dist/dimfall.min.css");
```

Reload the page (Ctrl+F5). It applies to everyone on the server, on the web, in the desktop and
mobile apps, and on TVs that use the web client. This line always gives the newest release: a new
one reaches your server by itself within about ten minutes (served by GitHub Pages from this
repository). The add-ons work the same way, for example
`https://dimfall.github.io/dimfall-jellyfin-theme/dist/addons/up-next.css`.

**Or pin a version.** A pinned version never changes under you, and an update is a choice you make
by changing the number; the releases list what changed:

```css
@import url("https://cdn.jsdelivr.net/gh/dimfall/dimfall-jellyfin-theme@0.1.2/dist/dimfall.min.css");
```

Pin when you set your own `--df-…` colours: the newest line also follows a major version, which
may rename a custom property or an add-on.

One person only: the same line under **Settings → Display → Custom CSS** applies it to that
account in that browser. People who prefer Jellyfin's own look can turn on **Disable server-provided
custom CSS** there.

### Without a CDN

The lines above load the theme and its fonts from GitHub Pages or jsDelivr, which see the address
of each browser that loads them. To keep everything on your own network, download `dist/` from a release, serve
that folder from any web server your Jellyfin users can reach (the fonts need it served with
`Access-Control-Allow-Origin` if it is on another host), and import `dimfall.min.css` from there.
The theme itself loads nothing from anywhere else: no web font service, no scripts, no tracking.

## Versions

| Jellyfin | Status                                |
| -------- | ------------------------------------- |
| 12.x     | Tested on 12.4, in the default layout |
| 10.11.x  | Tested on 10.11.11                    |
| 10.10.x  | Tested on 10.10.7                     |

From 10.11 on, Jellyfin's dashboard is a separate app that loads no custom CSS, so it keeps
Jellyfin's own look; on 10.10 it is themed too.

Each change is tested against those versions in Jellyfin's official Docker image, at desktop size,
on a phone and in Jellyfin's TV layout: sign-in, home, a library, the title pages of a film, a
series, a season and a collection, search, a menu, the player with its menus, Skip Intro and Up
Next (and the dashboard on 10.10), with a contrast check on each.
Pick Jellyfin's **Dark** theme under Settings → Display; the others work but this theme replaces
their colours. There is one dark look, like Dimfall's.

## Make it yours

Everything takes its values from custom properties. Override them after the import line:

```css
@import url("https://cdn.jsdelivr.net/gh/dimfall/dimfall-jellyfin-theme@0.1.2/dist/dimfall.min.css");

:root {
  --df-accent: #8fb4d9;
  --df-accent-rgb: 143 180 217;
  --df-accent-soft: rgb(143 180 217 / 0.14);
}
```

| Property                                             | What it colours                                                                                |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `--df-accent`, `--df-accent-rgb`, `--df-accent-soft` | Progress, watched, the selected tab, Play, focus; the same colour as numbers, and a faint wash |
| `--df-on-accent`                                     | Text and icons on the accent                                                                   |
| `--df-ground`                                        | The page                                                                                       |
| `--df-bar`                                           | Header and side drawer                                                                         |
| `--df-surface-card`                                  | Dialogs, menus, the sign-in card                                                               |
| `--df-raised`, `--df-raised-2`                       | Buttons and placeholders                                                                       |
| `--df-ink`, `--df-ink-muted`                         | Text and secondary text                                                                        |
| `--df-logo`                                          | Jellyfin's own logo (the ink colour; the amber-logo add-on sets the accent)                    |
| `--df-radius-md`                                     | Posters (8px); `--df-radius-full` for pills                                                    |
| `--df-font-display`, `--df-font-body`                | Titles, and everything else                                                                    |
| `--df-hero`, `--df-poster`                           | The height of a title page's backdrop, and the width of its poster                             |

Keep text and its background at least 4.5:1 apart (WCAG AA) when you change colours.

## Add-ons

Optional, each one line after the theme:

| Add-on                          | What it does                                                                                                                                                                                |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dist/addons/up-next.css`       | Marks Continue Watching and Next Up on the home screen with an amber bar, as Dimfall marks what to watch now, and thickens their progress bars                                              |
| `dist/addons/system-fonts.css`  | Uses the device's own fonts: the theme then downloads no fonts at all                                                                                                                       |
| `dist/addons/amber-logo.css`    | Shows Jellyfin's own logo in the amber accent; by default the theme shows it in the text colour, so amber stays for what is active                                                          |
| `dist/addons/library-names.css` | Shows the libraries' names under their pictures on the home screen again, for pictures you made without the name in them (Jellyfin's own pictures have it, so the theme does not repeat it) |

```css
@import url("https://cdn.jsdelivr.net/gh/dimfall/dimfall-jellyfin-theme@0.1.2/dist/addons/up-next.css");
```

## Plugins

These plugins add screens of their own to Jellyfin; the theme dresses them in the same colours,
type and buttons, with nothing to set up. Each keeps its own layout.

<p align="center">
  <img src="screenshots/readme/media-bar.jpg" width="80%" alt="The Media Bar plugin's spotlight over home, with an amber Play pill and amber dots">
</p>

| Plugin                                                                                | What changes                                                                                                           |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [Media Bar](https://github.com/IAmParadox27/jellyfin-plugin-media-bar)                | The spotlight over home gets a title page's scrims, an amber Play pill, quiet round buttons and amber dots             |
| [Jellyfin Enhanced](https://github.com/n00bcodr/Jellyfin-Enhanced)                    | Its panel (press <kbd>?</kbd>) becomes a Dimfall card with its sections as a sidebar; its toasts look like the theme's |
| [Home Screen Sections](https://github.com/IAmParadox27/jellyfin-plugin-home-sections) | Its rows use the theme's cards; Top Ten numbers in the display face, quiet badges                                      |
| [Intro Skipper](https://github.com/intro-skipper/intro-skipper)                       | From Jellyfin 10.10 it uses Jellyfin's own Skip button, which is a glass pill that turns amber                         |

The tests put in the markup these plugins build and load their own stylesheets, so a plugin
update that renames things can still slip through: open an issue when one looks off.

## Accessibility and motion

Text meets WCAG AA contrast, every control keeps a visible amber focus ring (also outside the TV
layout, where Jellyfin shows none), and nothing is hidden: where a title logo stands in for the
written title, or a library's picture for its name, the text is still there for screen readers.
In the TV layout focus is meant to be seen from the sofa: the focused poster grows a little and
wears a thick amber ring, a focused button fills amber, and text is a quarter larger. With
**reduce transparency** on, or in a browser without blur, the header, drawer and menus are solid.
Motion is short and only moves and fades; with **reduce motion** on in your system, nothing moves.

## How it is made

The theme is generated from Dimfall's design tokens, so it shares the app's exact colours, type
and timing. It is developed in the Dimfall repository under
[`themes/jellyfin`](https://github.com/dimfall/dimfall/tree/main/themes/jellyfin): send pull requests
there; issues are welcome here. In the Dimfall repository, `pnpm theme:build` writes `dist/`.

## License

[MIT](LICENSE). The fonts in `dist/fonts/`, Bricolage Grotesque and Atkinson Hyperlegible Next,
are under the SIL Open Font License 1.1; the license texts are next to them.
