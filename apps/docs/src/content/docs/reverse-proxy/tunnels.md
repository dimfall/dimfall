---
title: Tailscale or Cloudflare Tunnel
description: HTTPS for Dimfall without opening a port, through Tailscale or a Cloudflare Tunnel.
sidebar:
  order: 6
---

## Tailscale

For a server only you and the people on your tailnet use. On the machine that runs Dimfall, with
Tailscale installed and HTTPS certificates turned on for your tailnet (admin console, DNS, HTTPS
Certificates):

```bash
tailscale serve --bg 8080
```

Dimfall is then at `https://<machine>.<tailnet>.ts.net`. In Dimfall:

- Public address: `https://<machine>.<tailnet>.ts.net`
- Trusted proxies: `127.0.0.1` when Dimfall runs outside Docker (Proxmox); with Dimfall in Docker,
  the Docker network's range ([which address is the proxy?](/reverse-proxy/overview/))

When Dimfall runs in Docker, run `tailscale serve` on the host; the published port 8080 is what it
forwards to.

## Cloudflare Tunnel

For a public address without opening ports. With `cloudflared` running on the same machine (or in
the same Compose file) and a tunnel created in the Cloudflare dashboard (Zero Trust, Networks,
Tunnels):

1. Add a **public hostname**, such as `tv.example.com`.
2. Service type `HTTP`, URL `localhost:8080` (or `app:8080` when `cloudflared` runs in the same
   Compose file).

In Dimfall:

- Public address: `https://tv.example.com`
- Trusted proxies: the address `cloudflared` connects from: `127.0.0.1` on the same machine, the
  Compose network's range in Docker.

:::note
Traffic through a Cloudflare Tunnel is decrypted at Cloudflare. That is how tunnels work; decide if
it is acceptable for your server. Tailscale does not do this.
:::
