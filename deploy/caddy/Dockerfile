# Caddy with the Cloudflare DNS plugin, which lets it get certificates without
# the server being reachable from the internet. To update, change the versions
# here and rebuild.
FROM caddy:2.11.9-builder-alpine AS build
# GOFLAGS: compile only two packages at a time, to need less memory on the home
# server. GOAMD64: plain x86-64, because its processor has no SSE4.
ENV GOFLAGS=-p=2 GOAMD64=v1
RUN xcaddy build v2.11.9 --with github.com/caddy-dns/cloudflare@v0.2.4

FROM caddy:2.11.9-alpine
COPY --from=build /usr/bin/caddy /usr/bin/caddy
COPY Caddyfile /etc/caddy/Caddyfile
