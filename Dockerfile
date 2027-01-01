# Everything in one image: dashboard, runner, voice, rendering and the Claude command line.
FROM node:22-bookworm-slim AS node

FROM ubuntu:24.04
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 python3-venv curl ca-certificates tini && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
  && useradd -m -s /bin/bash pan
RUN npm install -g @anthropic-ai/claude-code
WORKDIR /app
RUN chown pan:pan /app && mkdir /data && chown pan:pan /data
USER pan
# The voice model is large and rarely changes, so it gets its own layer.
COPY --chown=pan:pan packages/voice/setup.mjs packages/voice/setup.mjs
RUN node packages/voice/setup.mjs
COPY --chown=pan:pan package.json package-lock.json ./
COPY --chown=pan:pan packages/animation/package.json packages/animation/
COPY --chown=pan:pan packages/brain/package.json packages/brain/
COPY --chown=pan:pan packages/core/package.json packages/core/
COPY --chown=pan:pan packages/publish/package.json packages/publish/
COPY --chown=pan:pan packages/studio/package.json packages/studio/
COPY --chown=pan:pan packages/voice/package.json packages/voice/
COPY --chown=pan:pan apps/daemon/package.json apps/daemon/
COPY --chown=pan:pan apps/dashboard/package.json apps/dashboard/
RUN npm ci
COPY --chown=pan:pan . .
RUN npm run build
ENV PAN_DATA_DIR=/data PAN_BIND=0.0.0.0 PORT=4400
VOLUME /data
HEALTHCHECK --interval=30s --start-period=30s CMD curl -fsS -H "Host: ${PAN_PUBLIC_URL#https://}" http://127.0.0.1:4400/healthz || exit 1
ENTRYPOINT ["tini", "--"]
CMD ["npm", "start"]
