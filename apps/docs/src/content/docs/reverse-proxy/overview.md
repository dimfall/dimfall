---

title: HTTPS and the reverse proxy
description: Why Dimfall wants HTTPS, and the two settings every reverse proxy setup needs.
sidebar:
order: 1
label: Overview
---

Dimfall listens on plain HTTP, on port 8080, and leaves certificates to the reverse proxy or tunnel
you already have ([ADR 0012](https://github.com/dimfall/dimfall/blob/main/docs/adr/0012-https-through-the-users-proxy.md)).

## What needs HTTPS

Everything works over plain HTTP on a home network, except what browsers only allow on a secure
connection:

| Needs HTTPS                               | Why                                                   |
| ----------------------------------------- | ----------------------------------------------------- |
| Installing the app on a phone or computer | Browsers only install a web app from a secure origin  |
| Offline use and the offline write queue   | The service worker needs a secure origin              |
| Push notifications                        | Web push needs a service worker                       |
| Passkeys                                  | WebAuthn needs a secure origin and the public address |

Over plain HTTP the app shows a banner that says so. `http://localhost` counts as secure, so on the
machine itself everything works.

## The two settings

Whatever proxy you use, tell Dimfall two things. Both are in the setup wizard and in
**Settings → Manage → Server**, or can be pinned with environment variables:

| Setting         | Variable          | What to enter                                                                                                            |
| --------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Public address  | `PUBLIC_URL`      | The address people type, such as `https://tv.example.com`. Links in e-mails, invitations, webhooks and passkeys use it   |
| Trusted proxies | `TRUSTED_PROXIES` | The address the proxy connects to Dimfall from, such as `10.0.0.2`, or a range like `172.18.0.0/16`, separated by commas |

Only a trusted proxy may tell Dimfall the visitor's real address (`X-Forwarded-For`). Sign-in
limits and sessions count per address, so:

- Without a trusted proxy, every visitor looks like the proxy, and one person's wrong passwords can
  slow down everyone.
- Never trust an address range that ordinary visitors can connect from, or they can pretend to be
  anyone.

:::tip[Which address is the proxy?]

- Proxy and Dimfall on the same machine, both outside Docker (Proxmox): `127.0.0.1`.
- Proxy on the host, Dimfall in Docker: Dimfall sees the Docker network's gateway, not
  `127.0.0.1`, so trust that network's range, shown by `docker network inspect <network>` (often
  `172.17.0.0/16` or `172.18.0.0/16`).
- Proxy in Docker on the same Compose network: that network's range, shown by
  `docker network inspect <network>` (often `172.18.0.0/16`).
- Proxy on another machine: that machine's LAN address.
  :::

## Pick your setup

| You have                    | Page                                                                |
| --------------------------- | ------------------------------------------------------------------- |
| Nothing yet, and a domain   | [Caddy](/reverse-proxy/caddy/): automatic certificates in two lines |
| Nginx Proxy Manager         | [Nginx Proxy Manager](/reverse-proxy/nginx-proxy-manager/)          |
| Traefik                     | [Traefik](/reverse-proxy/traefik/)                                  |
| Plain nginx                 | [nginx](/reverse-proxy/nginx/)                                      |
| No open ports, or no domain | [Tailscale or Cloudflare Tunnel](/reverse-proxy/tunnels/)           |

The proxy should send everything under the address to Dimfall: the app, `/api`, the calendar links
under `/ical/` and the media server webhooks under `/hooks/`. Imports are read in the browser
and sent in small batches, so no special upload size is needed; profile photos are small.
