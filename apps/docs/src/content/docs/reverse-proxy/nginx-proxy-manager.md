---
title: Nginx Proxy Manager
description: HTTPS for Dimfall with Nginx Proxy Manager.
sidebar:
  order: 3
---

1. In Nginx Proxy Manager, open **Hosts → Proxy Hosts → Add Proxy Host**.
2. **Details:**
   - Domain names: `tv.example.com`
   - Scheme: `http`
   - Forward hostname or IP: the Dimfall machine's address, or the container name when both are on
     the same Docker network
   - Forward port: `8080`
   - Turn on **Block Common Exploits**. Websockets support is not needed.
3. **SSL:** request a new Let's Encrypt certificate, and turn on **Force SSL** and **HTTP/2
   Support**. Turn on **HSTS** once everything works.
4. Save.

In Dimfall (wizard, or **Settings → Address and proxies**):

- Public address: `https://tv.example.com`
- Trusted proxies: the address Nginx Proxy Manager connects from. On another machine, that
  machine's LAN address. In Docker on the same network, that network's range (find it with
  `docker network inspect <network>`).

Nginx Proxy Manager sets `X-Forwarded-For` and `X-Forwarded-Proto` on every proxy host by itself;
no custom configuration is needed.
