---

title: Inviting people
description: Give the people in your household their own account on your Dimfall server.
sidebar:
order: 2
---

On your own server, accounts are made with an invitation link: there is no open sign-up. Everyone
gets their own account, with their own history, ratings and lists.

## Make an invitation

1. Open **Settings → Manage → Invitations**.
2. Optionally enter the person's e-mail address: then only that address can use the link.
3. Choose **Make link**, copy it, and send it to the person in any way you like.

An invitation link works once and expires after a week. **Revoke** takes back a link that was not
used yet. The person opens the link, picks a username and a password, and is signed in.

When you have set up [Sign in with Jellyfin or an OIDC provider](/first-steps/sign-in-with-jellyfin-or-oidc/),
the person can choose that on the invitation page instead of a password.

The link uses the public address set in the wizard, so set that first
([HTTPS and the reverse proxy](/reverse-proxy/overview/)).

## One device, several people

On a shared tablet or a computer by the TV, more than one account can be signed in at the same
time. Choose **Switch account** (the two-arrow button next to your name), then **Add an account**; whoever is
signed in stays signed in. Switching back is one tap.

Each person can set a **PIN for switching to you** (4 to 8 digits) in **Settings**, so that
others on the shared device cannot open their account by switching.

## When someone forgets their password

| Your server has            | What to do                                                                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| E-mail set up (`SMTP_URL`) | The person uses **Forgot password** on the sign-in page, or an admin chooses **Send reset mail** in Manage → Accounts   |
| No e-mail                  | An admin chooses **Make reset link** in Manage → Accounts and passes the link on. It works once and expires in 24 hours |

What to do when the only admin forgets their password is in the
[FAQ](/help/faq/#i-forgot-the-admin-password).

## A public instance

On a server started with `MODE=public` people sign up by themselves with an e-mail address and confirm it; there
are no invitations. The operator can close sign-up and set a cap on the number of accounts.
