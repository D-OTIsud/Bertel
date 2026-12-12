FROM node:22-alpine3.24@sha256:8c7ad0093e7838e84a018eded5e2cde4d15d092acb5a9b0f1bb34b7949317e71 AS builder
WORKDIR /app

# Build-time env for Next.js (required for npm run build)
ARG NEXT_PUBLIC_SUPABASE_URL=
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY=
ARG NEXT_PUBLIC_ENABLE_DEMO_MODE=false
ARG NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS=false
ARG NEXT_PUBLIC_MAP_STYLE_CLASSIC=https://demotiles.maplibre.org/style.json
ARG NEXT_PUBLIC_MAP_STYLE_SATELLITE=https://tiles.openfreemap.org/styles/liberty
ARG NEXT_PUBLIC_MAP_STYLE_TOPO=https://tiles.openfreemap.org/styles/bright

ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL \
    NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY \
    NEXT_PUBLIC_ENABLE_DEMO_MODE=$NEXT_PUBLIC_ENABLE_DEMO_MODE \
    NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS=$NEXT_PUBLIC_ENABLE_LEGACY_PHOTO_VARIANTS \
    NEXT_PUBLIC_MAP_STYLE_CLASSIC=$NEXT_PUBLIC_MAP_STYLE_CLASSIC \
    NEXT_PUBLIC_MAP_STYLE_SATELLITE=$NEXT_PUBLIC_MAP_STYLE_SATELLITE \
    NEXT_PUBLIC_MAP_STYLE_TOPO=$NEXT_PUBLIC_MAP_STYLE_TOPO \
    NODE_OPTIONS="--max-old-space-size=4096" \
    NEXT_TELEMETRY_DISABLED=1

# Common runtime compatibility for Next.js deps on Alpine (e.g. sharp)
# Reviewed Alpine 3.24 security floors; fail the build if fixes are unavailable.
RUN apk add --no-cache libc6-compat \
    'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32' \
    'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' 'zlib>=1.4-r0'

COPY package.json package-lock.json ./
# The reviewed file dependency is already patched; installation needs no hook.
COPY vendor/ ./vendor/
# Keep the same explicit lockfile installation option as CI.
RUN npm ci --legacy-peer-deps

COPY . .
RUN npm run build

FROM node:22-alpine3.24@sha256:8c7ad0093e7838e84a018eded5e2cde4d15d092acb5a9b0f1bb34b7949317e71 AS runner
RUN apk add --no-cache gettext libc6-compat \
    'busybox>=1.37.0-r32' 'busybox-binsh>=1.37.0-r32' 'ssl_client>=1.37.0-r32' \
    'libcrypto3>=3.5.10-r0' 'libssl3>=3.5.10-r0' 'zlib>=1.4-r0'

# The standalone server starts with node directly. Package managers are build
# tools, and their global dependency trees are not part of the runtime contract.
# Keep Node, the shell, envsubst and wget used by entrypoint/healthcheck.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-v* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
      /usr/local/bin/yarn /usr/local/bin/yarnpkg /usr/local/bin/pnpm /usr/local/bin/pnpx \
    && command -v node \
    && command -v sh \
    && command -v envsubst \
    && command -v wget

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

COPY docker/entrypoint.sh /entrypoint.sh
COPY --from=builder --chown=node:node /app/.next/standalone /app
COPY --from=builder --chown=node:node /app/.next/static /app/.next/static
COPY --from=builder --chown=node:node /app/public /app/public

# Windows checkouts can contain CRLF; the Linux shebang must use LF.
RUN sed -i 's/\r$//' /entrypoint.sh && chmod +x /entrypoint.sh

WORKDIR /app

# Non-root runtime: entrypoint.sh regenerates public/runtime-config.js on every
# start (envsubst), so that path — copied with --chown above — must stay writable by "node".
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/api/health" >/dev/null || exit 1

ENTRYPOINT ["/entrypoint.sh"]
CMD ["node", "server.js"]
