---
title: Traefik
description: HTTPS for Dimfall with Traefik and Docker labels.
sidebar:
  order: 4
---

This assumes Traefik already runs in Docker, with an entry point `websecure` on port 443, a
certificate resolver called `letsencrypt`, and a Docker network `proxy` that Traefik is on. Change
the names to yours.

```yaml title="compose.yml"
services:
  app:
    image: ghcr.io/dimfall/dimfall:latest
    restart: unless-stopped
    volumes:
      - app-data:/data
    networks: [proxy]
    environment:
      PUBLIC_URL: https://tv.example.com
      # The range of the proxy network: docker network inspect proxy
      TRUSTED_PROXIES: 172.18.0.0/16
    labels:
      - traefik.enable=true
      - traefik.http.routers.dimfall.rule=Host(`tv.example.com`)
      - traefik.http.routers.dimfall.entrypoints=websecure
      - traefik.http.routers.dimfall.tls.certresolver=letsencrypt
      - traefik.http.services.dimfall.loadbalancer.server.port=8080

networks:
  proxy:
    external: true

volumes:
  app-data:
```

There is no `ports:` section: the app is only reachable through Traefik. Traefik adds
`X-Forwarded-For` by itself.

Make sure no other container that strangers can reach shares the `proxy` network with an address
in the trusted range; when in doubt, give the network a fixed small subnet, as in the
[Caddy example](/reverse-proxy/caddy/#caddy-in-the-same-compose-file).
