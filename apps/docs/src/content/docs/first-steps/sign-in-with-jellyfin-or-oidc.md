---

title: Sign in with Jellyfin or OIDC
description: Let people sign in with their Jellyfin account or with Authentik, Authelia, Keycloak, Pocket ID, Google or another OpenID Connect provider.
sidebar:
order: 3
---

Besides a password and a passkey, your server can offer two more ways to sign in:

- **Sign in with Jellyfin**: people use the username and password of their Jellyfin account.
- **OIDC** (OpenID Connect): people sign in at an identity provider you already run, such as
  Authentik, Authelia, Keycloak or Pocket ID, or at Google.

Both are set up by an admin in **Settings → Manage → Sign-in**. They exist only on your own server,
not on a public instance.

## Who can get in

For each provider you choose what happens when someone signs in who has no account here yet:

| New accounts                                                                         | What happens                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Only invited people** (default)                                                    | Only people who already have an account and linked the provider, or who open an [invitation link](/first-steps/inviting-people/) and choose the provider there instead of a password                                                                                                                              |
| **Anyone with a Jellyfin account on that server** / **Anyone who can sign in there** | Everyone who can sign in at the provider gets an account here on first sign-in. With Jellyfin, the person is asked first whether they want a new account or already have one: someone who signed up with a password then signs in that way and links Jellyfin in Account, so they do not end up with two accounts |

For OIDC, "anyone who can sign in there" means anyone with an account at that provider. For Google that is anyone with a Google
account, so keep Google on **Only invited people**.

## Sign in with Jellyfin

You need a Jellyfin server connected under **Manage → Media servers**
([Jellyfin and Emby](/integrations/jellyfin-emby/)). Emby and Plex cannot be used for signing in.

1. Open **Manage → Sign-in**, switch on **Sign in with Jellyfin** and pick the server.
2. Choose who can get in (above).

The sign-in page now shows **Sign in with Jellyfin**. The username and password go to your Jellyfin
server once to check them; Dimfall never stores them. Someone who signs in this way is also linked
to that server for tracking, so their history comes in.

## Add an OIDC provider

OIDC is marked **Beta** in Manage: it is tested against a stand-in provider, not yet
against a real one. Keep a password or passkey on your admin account.

OIDC needs the public address of your server (set in the wizard, or under **Manage → Server**),
because the provider sends people back to it.

1. Open **Manage → Sign-in** and choose **Add a provider**.
2. Give it a name (shown on the button, such as "Authentik") and a short ID (such as `authentik`).
   The ID is part of the Redirect URI and cannot be changed later.
3. Copy the **Redirect URI** shown there. It looks like
   `https://dimfall.example.com/api/auth/callback/authentik`.
4. In your identity provider, create an OAuth2/OpenID client (a _confidential_ client, flow
   _authorization code_), paste the Redirect URI, and allow the scopes `openid`, `profile` and
   `email`.
5. Back in Dimfall, enter the provider's **issuer URL**, the **client ID** and the **client
   secret**, choose who can get in, and save. Dimfall checks the issuer straight away and says what
   is wrong if it cannot read it.

The client secret is stored encrypted and is never shown again; leave the field empty when you
edit a provider to keep it.

### Issuer URLs

| Provider  | Issuer URL                                                                                            |
| --------- | ----------------------------------------------------------------------------------------------------- |
| Authentik | `https://auth.example.com/application/o/<application slug>/`                                          |
| Authelia  | `https://auth.example.com`                                                                            |
| Keycloak  | `https://auth.example.com/realms/<realm>`                                                             |
| Pocket ID | `https://id.example.com`                                                                              |
| Google    | `https://accounts.google.com` (create the client in the Google Cloud console, type _Web application_) |

Any other provider works if it publishes `/.well-known/openid-configuration` under its issuer URL.

## Linking an existing account

Each person can link or unlink a provider in **Settings → Account → Sign-in methods**. Linking
asks for your Dimfall password first (as adding a passkey does), then takes you through the
provider once. A password reset removes every linked provider, so someone who borrowed a session
cannot keep a way in.

A first sign-in with OIDC also joins an existing account automatically, but only when the
provider says the e-mail address is verified **and** the account here has the same, verified
address, and never for an admin account (an admin links providers in Account). In every other case the sign-in page says that an account with that address exists; the
person signs in the usual way and links the provider in Account.

The last way to sign in cannot be unlinked: add a password or a passkey first.

## Removing a provider

Switching a provider off hides its button and keeps the links, so switching it on again restores
them. Deleting a provider also removes every link to it. Manage tells you first how many people
have no other way to sign in; give them a password with **Make reset link** under
**Manage → Accounts**.

## When it does not work

| The sign-in page says                                                    | Check                                                                                                                                                    |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| … is not set up to create new accounts here                              | The provider is on _Only invited people_: send an invitation, or let the person link it in Account                                                       |
| An account with this e-mail exists                                       | Sign in another way and link the provider in Account, or verify the address at the provider                                                              |
| The sign-in did not finish, or the sign-in provider could not be reached | The Redirect URI at the provider must match exactly; check the client secret; the server's clock must be right                                           |
| No account here is linked to this Jellyfin user yet                      | Link Jellyfin in Account, or send an invitation                                                                                                          |
| That Jellyfin user already belongs to another account here (in Account)  | The person has a second account made by signing in with Jellyfin. If it holds nothing they want, delete it in **Manage → Users** and link Jellyfin again |
