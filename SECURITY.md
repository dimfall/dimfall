# Security

## Reporting a vulnerability

Please do not open a public issue. Report it privately: on this repository's **Security** tab,
choose **Report a vulnerability** ([how private reporting works](https://docs.github.com/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability)).

Say what you found, how to reproduce it, and what an attacker could do with it. If you have a
suggestion for a fix, that is welcome too.

- You get an acknowledgement within **7 days**.
- We keep you informed while it is being fixed, and credit you in the release notes if you want.
- Please give us reasonable time to release a fix before you share details.

## Supported versions

Fixes go into the **latest release**. Self-hosted instances should update to it; Manage shows an
admin when a new version is out (when the update check is switched on).

## Scope

In scope: the server, the web app, the installer and the container image in this repository.
Out of scope: problems in a self-hosted setup that come from its own configuration (for example a
reverse proxy that does not set HTTPS), and third-party services such as TMDB or a media server.

How the app handles security (accounts, sessions, uploads, outgoing requests, logging) is described
in [`docs/engineering.md`](docs/engineering.md) §7.
