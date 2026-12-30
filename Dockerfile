# Multi-stage production build for OxSteed (Node.js + React SPA)
# Stage 1: Resolve one release identity for both browser and server artifacts.
FROM node:22.23.4-alpine AS release-meta
WORKDIR /source
COPY . .
ARG SENTRY_RELEASE
ARG COMMIT_SHA
ARG SOURCE_COMMIT
ARG GIT_SHA
RUN node scripts/build-release-metadata.cjs

# Stage 2: Build client (Vite)
FROM node:22.23.4-alpine AS client-build
WORKDIR /app/client
COPY client/package*.json ./
RUN npm ci
COPY client/ .
ARG VITE_SENTRY_DSN
ARG VITE_SENTRY_SEND_DEFAULT_PII=false
ARG VITE_AWS_LOCATION_API_KEY
ARG VITE_GIPHY_API_KEY
ARG VITE_AWS_LOCATION_REGION=us-east-1
ARG SENTRY_RELEASE
ARG COMMIT_SHA
ARG SOURCE_COMMIT
ARG VITE_APP_VERSION
ENV VITE_SENTRY_DSN=${VITE_SENTRY_DSN}
ENV VITE_SENTRY_SEND_DEFAULT_PII=${VITE_SENTRY_SEND_DEFAULT_PII}
ENV VITE_AWS_LOCATION_API_KEY=${VITE_AWS_LOCATION_API_KEY}
ENV VITE_AWS_LOCATION_REGION=${VITE_AWS_LOCATION_REGION}
ENV VITE_GIPHY_API_KEY=${VITE_GIPHY_API_KEY}
ENV SENTRY_RELEASE=${SENTRY_RELEASE}
ENV COMMIT_SHA=${COMMIT_SHA}
ENV SOURCE_COMMIT=${SOURCE_COMMIT}
ENV VITE_APP_VERSION=${VITE_APP_VERSION}
COPY --from=release-meta /release /tmp/oxsteed-release
RUN release="$(cat /tmp/oxsteed-release)"; \
    SENTRY_RELEASE="$release" VITE_SENTRY_RELEASE="$release" VITE_APP_VERSION="$release" npm run build

# Stage 3: Build and run server + client
FROM node:22.23.4-alpine
LABEL maintainer="OxSteed Team"

# FFmpeg/ffprobe are required by the quarantine-gated video processing worker.
# Install them in the final runtime stage, not only the CI runner/build stage.
RUN apk add --no-cache dumb-init curl ffmpeg su-exec \
    && /usr/bin/ffmpeg -version >/dev/null \
    && /usr/bin/ffprobe -version >/dev/null

WORKDIR /app

# Copy server dependencies
COPY server/package*.json server/
WORKDIR /app/server
# Keep test and development tooling out of the production runtime image.
RUN npm ci --omit=dev
# Release-dependent ARG/ENV/LABEL values must follow the invariant OS and
# dependency installation layers so changing Git identity does not reinstall them.
ARG SENTRY_RELEASE
ARG COMMIT_SHA
ARG SOURCE_COMMIT
ENV SENTRY_RELEASE=${SENTRY_RELEASE}
ENV COMMIT_SHA=${COMMIT_SHA}
ENV SOURCE_COMMIT=${SOURCE_COMMIT}
LABEL org.opencontainers.image.revision="${SOURCE_COMMIT}" \
      org.opencontainers.image.version="${SENTRY_RELEASE}"

# Copy server code
COPY server/ .
# Runtime validates every frozen historical SQL byte before a migration.
COPY docs/migration-consolidation/historical-migration-inventory-1640.json /app/docs/migration-consolidation/historical-migration-inventory-1640.json

# Copy built client to correct location expected by server (../client/dist)
COPY --from=client-build /app/client/dist /app/client/dist
# Keep the source locale catalogs available for server-rendered SEO metadata.
COPY --from=client-build /app/client/src/locales /app/client/src/locales
COPY --from=client-build /app/client/src/i18n/locales /app/client/src/i18n/locales
# Keep a non-secret content release when Coolify does not inject commit metadata.
COPY --from=release-meta /release /app/server/.release
COPY --from=release-meta /release-metadata.json /app/server/.release-metadata.json

WORKDIR /app/server

# Run as non-root (D-2429). Runtime dirs exist in the image owned by node
# so fresh named volumes inherit that ownership; Compose services mounting
# pre-existing root-owned volumes start as root and the entrypoint migrates
# ownership, then drops to node via su-exec before exec'ing the app.
RUN mkdir -p /app/server/uploads /app/server/runtime/web-assets \
      /app/server/runtime/uploads /tmp \
    && chown -R node:node /app
USER node

# Readiness check: migrations, database, configured Redis, realtime, and workers.
HEALTHCHECK --interval=30s --timeout=10s --start-period=90s --retries=5 \
  CMD curl -fsS "http://localhost:${PORT:-5000}/ready" || exit 1

# Use dumb-init to handle signals properly
ENTRYPOINT ["/usr/bin/dumb-init", "--", "sh", "scripts/docker-entrypoint.sh"]

# Combined startup runs migrations; web replacements verify the existing schema.
# npm exits on SIGTERM before Node can withdraw readiness and drain connections.
# The shell must exec Node so dumb-init waits for the application's shutdown.
CMD ["sh", "scripts/start-container.sh"]

# Port
EXPOSE 5000
