---
title: nginx
description: HTTPS for Dimfall with a plain nginx server block.
sidebar:
  order: 5
---

```nginx title="/etc/nginx/sites-available/dimfall"
server {
    listen 443 ssl;
    http2 on;
    server_name tv.example.com;

    ssl_certificate     /etc/letsencrypt/live/tv.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/tv.example.com/privkey.pem;

    add_header Strict-Transport-Security "max-age=31536000" always;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name tv.example.com;
    return 301 https://$host$request_uri;
}
```

Get the certificate with certbot (`certbot --nginx -d tv.example.com`) or your usual tool, then
`nginx -t && systemctl reload nginx`.

In Dimfall (wizard, or **Settings → Address and proxies**):

- Public address: `https://tv.example.com`
- Trusted proxies: `127.0.0.1` when nginx and Dimfall run on the same machine outside Docker; with
  Dimfall in Docker, the Docker network's range ([which address is the proxy?](/reverse-proxy/overview/));
  with nginx on another machine, its address.
