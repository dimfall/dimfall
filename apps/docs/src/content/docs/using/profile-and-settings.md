---

title: Profile and settings
description: Your profile, favourites and photo, following people, switching accounts, and the settings most people use.
sidebar:
order: 9
---

## Your profile

**Profile** (in the sidebar, or the last tab on a phone) is about you and what you watch: your
photo and name, how many films and episodes you have watched, a link to your friends, **Share
profile** and **Settings**. Under that:

- **Favourites**: up to four films and four series. **Pick favourites** (later **Edit favourites**)
  opens a picker of titles you have watched; tap a poster to add or remove it, in the order you tap.
  Find one with **Find in what you watched**. Favourites show on your profile and your public one.
- **Your 2026**: the year so far in hours, episodes, films and streak, with **All statistics**
  ([statistics](/using/statistics/)).
- **Recently watched**, **Lists** ([lists](/using/lists/)) and **People you follow**.

### A public profile

**Share profile** makes a link anyone can open without an account. It shows your name, this year in
numbers, what you watch most, your favourites, and the lists and reviews you share by link, never
your history. **Stop sharing** ends it.

### Profile photo

Tap your photo, then **Choose a photo** (JPEG, PNG or WebP). Drag to move it and use **Zoom** to
fit the circle, then **Save photo**. Friends see it next to your name. **Remove photo** takes it
away. A photo that is too large is refused; try a smaller one.

### Following people

On an actor's or director's page, **Follow** means you hear about their new films and series, as a
notification. They are listed under **People you follow** on your profile. There is a limit; at it,
Dimfall says **You follow the most people you can.**

## Switching accounts on one device

**Settings → Account → Switch account** lists the accounts signed in on this device. Switch with a
tap; **Add an account** signs in another one while the current one stays signed in. Each keeps its
own history, ratings and lists.

On a shared device, set a **PIN for switching to you** (4 to 8 digits, **Set PIN**). Switching to
you then asks for it. To change or remove it, enter your current PIN or your password. Too many
wrong tries lock it for a quarter of an hour. A PIN only guards switching between accounts that are
already signed in; it is not a second password.

## Settings

**Settings** has a menu to jump between sections:

| Section                | What is there                                                                                                                                                                                                                                             |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Account**            | Your password, **Passkeys** (sign in with the device's own lock), **Sign-in methods** ([Jellyfin or OIDC](/first-steps/sign-in-with-jellyfin-or-oidc/), on your own server), **Switch account**, **Sign out**, the PIN, **Your data**, **Delete account** |
| **Viewing and region** | **Spoiler shield**, **Ask how it was**, **Reduce motion**, **Country**, **Time zone**, **Mark a series as stopped**, **My streaming services**                                                                                                            |
| **Friends**            | **Share what I watch with friends** (off by default), who can find you by e-mail on a public instance, people you blocked in comments, and a link to your friends                                                                                         |
| **Notifications**      | When and where, push on your devices, other channels ([notifications](/integrations/notifications/))                                                                                                                                                      |
| **Calendar link**      | [The private iCal link](/using/calendar/#your-own-calendar-app)                                                                                                                                                                                           |
| **Import**             | **Bring your history from another app** ([importing](/importing/overview/)), and linking your own Plex account                                                                                                                                            |
| **Requests**           | Your requests through Seerr; only when Seerr is connected                                                                                                                                                                                                 |
| **Manage**             | For admins; [first steps](/first-steps/setup-wizard/)                                                                                                                                                                                                     |
| **About**              | About Dimfall and the ways to support it                                                                                                                                                                                                                  |

Notes on the Viewing section:

- **Spoiler shield** blurs the stills, plots and titles of episodes you have not watched until you
  tap them. **Ask how it was** and **Reduce motion** are kept on the device you set them on;
  **Reduce motion** is also on by itself when the device asks for it.
- **Country** decides where **Where to watch** looks, and **My streaming services** depend on it.
- **Time zone** decides the air dates and countdowns you see; with nothing chosen it follows the
  device.
- **Your own Jellyfin, Emby or Plex server** is not a streaming service; connect it through
  [integrations](/integrations/overview/).

### Your data

**Settings → Account → Your data → Download my data** saves everything you tracked, rated and set
as one file. It never contains passwords or device keys. Another Dimfall, public or your own,
imports it ([importing a Dimfall export](/importing/dimfall/)).

**Delete my account** asks for your password. On a public instance nothing is lost for 14 days:
sign in again within that time and the deletion is cancelled; after that everything is erased. On a
server you run it is erased at once and cannot be undone. The only admin cannot delete their
account before making someone else admin.
