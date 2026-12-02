# The Family Hub API, which also serves the built web app.
#
# Node 26 and Debian were tried on the home server, whose processor is too old
# for some compiled packages. Before adding a package with compiled code, check
# that it runs there.

# Builds the app. Nothing from this stage is kept except what's copied out of it.
FROM node:26-slim AS build
WORKDIR /app

# The package lists first, so that packages are only installed again when they
# change.
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
RUN npm ci --no-audit --no-fund

COPY shared shared
COPY server server
COPY web web
RUN npm run build

# What runs.
FROM node:26-slim

# `vips` and `vipsheader`, for thumbnails.
RUN apt-get update \
  && apt-get install -y --no-install-recommends libvips-tools \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY web/package.json web/
# Only what the API needs to run. The web app's packages are in its build.
RUN npm ci --omit=dev --workspace server --workspace shared --no-audit --no-fund \
  && npm cache clean --force

COPY --from=build /app/shared/dist shared/dist
COPY --from=build /app/server/dist server/dist
COPY --from=build /app/web/dist web/dist

# A new volume for /app-data starts out with this folder's owner.
RUN mkdir /data /app-data \
  && chown 1000:2000 /app-data \
  && chmod 770 /app-data

ENV HOST=0.0.0.0 \
  PORT=3000 \
  DATA_DIR=/data \
  APP_DIR=/app-data \
  WEB_DIR=/app/web/dist

# The identity that owns the family's files (see docs/plan.md).
USER 1000:2000
EXPOSE 3000

# The umask keeps everyone else, apart from the owner and group, away from what
# the app creates. `exec` makes Node the main process, which is told to stop.
CMD ["sh", "-c", "umask 007 && exec node server/dist/server.js"]
