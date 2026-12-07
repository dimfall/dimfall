# 12. HTTPS is the user's proxy's job; the app guides, never blocks

- Status: accepted
- Date: 2026-10-07 (revised 2026-10-09)

## Context

PWA install, the service worker, web push and passkeys only work in a secure context. Most
self-hosters already have a reverse proxy. Some only have an IP address on their LAN.

## Decision

- The app listens on plain HTTP (port 8080) and does not manage certificates.
- Everything works over HTTP except PWA install, offline, push and passkeys (which also need the
  public URL, [ADR 0009](0009-auth.md)).
- When the context is not secure, the UI shows a banner that links to docs for three paths: an
  existing reverse proxy (snippets for Caddy, Nginx Proxy Manager and Traefik), `tailscale serve`,
  and Cloudflare Tunnel.
- The Proxmox installer asks for a domain and prints the matching snippet.

## Reasoning

A built-in ACME client or internal CA duplicates what every homelab already has. Getting a phone to
trust an internal CA is a support nightmare.

## Consequences

- The public URL and the trusted proxies are required for correct links, webhooks, passkeys and
  header auth. The wizard stores them in the database and the admin UI changes them. The
  environment variables `PUBLIC_URL` and `TRUSTED_PROXIES` are optional overrides that win when set,
  for setups configured from a compose file ([engineering §1](../engineering.md#1-configuration)).
