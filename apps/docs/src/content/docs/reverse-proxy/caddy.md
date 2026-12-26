---
title: Caddy
description: HTTPS for Dimfall with Caddy, on the same machine or in the same Compose file.
sidebar:
  order: 2
---

Caddy fetches and renews certificates by itself once a DNS record for your domain points at the
machine and ports 80 and 443 reach it.

## Caddy on the same machine

```caddy title="Caddyfile"
tv.example.com {
	encode zstd gzip
	reverse_proxy 127.0.0.1:8080
}
```

In Dimfall (wizard, or **Settings → Address and proxies**):

- Public address: `https://tv.example.com`
- Trusted proxies: `127.0.0.1` when Dimfall runs outside Docker (Proxmox); with Dimfall in Docker,
  the Docker network's range ([which address is the proxy?](/reverse-proxy/overview/))

## Caddy in the same Compose file

Add Caddy as a second service and stop publishing port 8080, so the app is only reachable through
Caddy:

```yaml title="compose.yml"
services:
  app:
    image: ghcr.io/dimfall/dimfall:beta
    restart: unless-stopped
    volumes:
      - app-data:/data
    networks: [web]
    environment:
      PUBLIC_URL: https://tv.example.com
      TRUSTED_PROXIES: 172.30.0.0/24

  caddy:
    image: caddy:2
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy-data:/data
    networks: [web]

networks:
  web:
    ipam:
      config:
        - subnet: 172.30.0.0/24

volumes:
  app-data:
  caddy-data:
```

```caddy title="Caddyfile"
tv.example.com {
	encode zstd gzip
	reverse_proxy app:8080
}
```

The fixed subnet makes the trusted range exact: only containers on this network, which is only
Caddy, may set the visitor's address. A public instance is set up the same way.
