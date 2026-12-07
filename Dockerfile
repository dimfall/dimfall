# syntax=docker/dockerfile:1
# Runs the release directory (ADR 0011) on Node 24. One volume: /data.
#
#   docker build .     builds the release directory from source, then the image
#   docker buildx build --build-context release=release/dimfall .
#                      takes a release directory built beforehand (`pnpm release:build`): the named
#                      context replaces the `release` stage, so nothing is built from source. The
#                      release workflow does this, so every architecture's image holds the very
#                      files of the release tarball.

FROM node:24-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f AS build
WORKDIR /src
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm release:build

FROM scratch AS release
COPY --from=build /src/release/dimfall /

FROM node:24-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f
ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=8080 \
    NODE_OPTIONS="--max-old-space-size=192 --disable-warning=ExperimentalWarning"
WORKDIR /opt/dimfall
COPY --from=release / /opt/dimfall
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health/ready').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server.mjs"]
