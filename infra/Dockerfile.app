# The studio app: web and worker run from this one image (different commands, see docker-compose.yml).
# Contains what the app starts as child programs: ffmpeg/ffprobe, pg_dump 17 (backups), cloudflared (Instagram link), OpenCode, and Claude Code (pinned to the version the
# login flow was tested with). No Docker CLI: renders go through the render service (infra/Dockerfile.render-runner), the only
# container with the socket.
FROM node:22-bookworm-slim

# Cache mounts (apt, npm) keep downloads on the build machine, outside the image: a retry or a version bump fetches only what changed.
# apt's files go to /aptcache because the base image deletes anything left in its default folder.
RUN --mount=type=cache,id=apt-bookworm,target=/aptcache,sharing=locked apt-get update \
 && apt-get install -y -o Dir::Cache::archives=/aptcache --no-install-recommends ffmpeg ca-certificates curl gnupg \
 && rm -rf /var/lib/apt/lists/*

# cloudflared: the Instagram tunnel (a short-lived public link Instagram fetches a Reel from). Pinned version, checked hash.
ARG TARGETARCH
ARG CLOUDFLARED_VERSION=2026.12.0
# OpenCode: the second film engine (ADR 0016). The version whose folder lock was probed; a new one needs the probes again.
ARG OPENCODE_VERSION=2.4.1
# PGDG's client, because Debian's own pg_dump is 15 and refuses to dump a Postgres 17 server. Own layer, with retries: the key
# download is the one step here that depends on a third-party host.
RUN --mount=type=cache,id=apt-bookworm,target=/aptcache,sharing=locked install -d /usr/share/keyrings \
 && curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg \
 && echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y -o Dir::Cache::archives=/aptcache --no-install-recommends postgresql-client-17 \
 && case "$TARGETARCH" in amd64) CF_SHA=55a73f40dfac9bee4a3bde83d8e8ff9364ba35816c4921adca949dc4fb9ba3ef;; arm64) CF_SHA=113022beb797eb4bb1fa4a32f451aac7ea013dbfad1a55ee22b59c424bf2d373;; *) echo "no cloudflared for $TARGETARCH"; exit 1;; esac \
 && curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 -o /usr/local/bin/cloudflared "https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-linux-${TARGETARCH}" \
 && echo "${CF_SHA}  /usr/local/bin/cloudflared" | sha256sum -c - && chmod 755 /usr/local/bin/cloudflared \
 && case "$TARGETARCH" in amd64) OC_ARCH=x64; OC_SHA=9ddd18e3faf64eaeccf6a0fcbc96a5c7a14520ae5fd5b61e5be51d894f478b47;; arm64) OC_ARCH=arm64; OC_SHA=cb28cf94541aeb62a4b2ea5997a99b5dd6bae595a772f36fbe279299f2032a4f;; esac \
 && curl -fsSL --retry 5 --retry-all-errors --retry-delay 3 -o /tmp/opencode.tar.gz "https://github.com/anomalyco/opencode/releases/download/v${OPENCODE_VERSION}/opencode-linux-${OC_ARCH}.tar.gz" \
 && echo "${OC_SHA}  /tmp/opencode.tar.gz" | sha256sum -c - && tar -xzf /tmp/opencode.tar.gz -C /usr/local/bin opencode && rm /tmp/opencode.tar.gz && chmod 755 /usr/local/bin/opencode && opencode --version \
 && apt-get purge -y curl gnupg && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/*

RUN --mount=type=cache,target=/root/.npm npm i -g @anthropic-ai/claude-code@2.1.332 --no-audit --no-fund && claude --version

# The app user. uid/gid are build arguments: on Linux the bind-mounted data folder belongs to the host user, so the wrapper
# (npm run compose:up) passes that uid/gid; the default suits macOS. The base image's own `node` user is removed so a host
# uid of 1000 does not collide with it. /home/app is owned by the app user: a named volume copies that ownership on first
# use, and a root-owned HOME makes claude read as "Not logged in".
ARG APP_UID=10002
ARG APP_GID=10002
RUN (userdel -r node || true) \
 && groupadd -g "$APP_GID" app \
 && useradd -m -u "$APP_UID" -g "$APP_GID" -s /bin/bash app \
 && mkdir /data && chown app:app /data

# On OrbStack the Docker socket's group is root (gid 0), so the worker's app user joins group root to start renders. Make sure that
# group gives it nothing else: drop group-root write bits everywhere (the base image leaves a few, e.g. man folders), and fail the build
# if any remain. The socket itself is mounted at run time, so it keeps its own permissions.
RUN find / -xdev \( -path /proc -o -path /sys -o -path /dev \) -prune -o -group 0 -perm -g+w ! -perm -o+w -exec chmod g-w {} + \
 && test -z "$(find / -xdev \( -path /proc -o -path /sys -o -path /dev \) -prune -o -group 0 -perm -g+w ! -perm -o+w -print)"

WORKDIR /app
COPY --chown=app:app package.json package-lock.json ./
# Dev dependencies stay: tsx runs the worker and the setup scripts.
# onnxruntime-node would download a CUDA binary from a GitHub release that is gone (404); the CPU build ships in the package.
ENV npm_config_onnxruntime_node_install_cuda=skip
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund && chown -R app:app /app
COPY --chown=app:app . .
ENV NEXT_TELEMETRY_DISABLED=1
USER app
RUN npm run build

ENV NODE_ENV=production \
    HOME=/home/app \
    STORAGE_ROOT=/data
# host.docker.internal counts as "this computer" only here: the container's hosts file pins it (voicestudio.ts isLoopbackHost).
ENV YTSTUDIO_IN_CONTAINER=1
EXPOSE 3000
CMD ["npm", "run", "start:container"]
