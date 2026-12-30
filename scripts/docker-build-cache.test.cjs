'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const dockerfile = readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8');
const stages = dockerfile.split(/^FROM /m).slice(1);
const instructions = (stage) => stage.split(/\r?\n/).filter((line) => /^(ARG|ENV|LABEL|RUN|COPY|WORKDIR|USER|ENTRYPOINT|CMD|HEALTHCHECK|EXPOSE)\b/.test(line));

test('runtime invariant OS and npm layers precede all commit-dependent metadata', () => {
  assert.equal(stages.length, 3);
  const runtime = instructions(stages[2]);
  const beforeRelease = runtime.slice(0, runtime.indexOf('ARG SENTRY_RELEASE'));
  assert.deepEqual(beforeRelease, [
    'LABEL maintainer="OxSteed Team"',
    'RUN apk add --no-cache dumb-init curl ffmpeg su-exec \\',
    'WORKDIR /app',
    'COPY server/package*.json server/',
    'WORKDIR /app/server',
    'RUN npm ci --omit=dev',
  ]);
  assert.ok(runtime.indexOf('COPY server/ .') > runtime.indexOf('ARG SOURCE_COMMIT'));
  for (const key of ['SENTRY_RELEASE', 'COMMIT_SHA', 'SOURCE_COMMIT']) {
    assert.equal(runtime.filter((line) => line === `ARG ${key}`).length, 1);
    assert.equal(runtime.filter((line) => line === `ENV ${key}=\${${key}}`).length, 1);
  }
  assert.match(stages[2], /LABEL org\.opencontainers\.image\.revision="\$\{SOURCE_COMMIT\}" \\\n\s+org\.opencontainers\.image\.version="\$\{SENTRY_RELEASE\}"/);
  assert.match(stages[2], /\/usr\/bin\/ffmpeg -version >\/dev\/null \\\n\s+&& \/usr\/bin\/ffprobe -version >\/dev\/null/);
});

test('client dependency layer precedes release args and authoritative release file remains shared', () => {
  const client = instructions(stages[1]);
  assert.deepEqual(client.slice(0, client.indexOf('RUN npm ci') + 1), [
    'WORKDIR /app/client',
    'COPY client/package*.json ./',
    'RUN npm ci',
  ]);
  assert.match(stages[0], /RUN node scripts\/build-release-metadata\.cjs/);
  assert.match(stages[1], /COPY --from=release-meta \/release \/tmp\/oxsteed-release/);
  assert.match(stages[1], /SENTRY_RELEASE="\$release" VITE_SENTRY_RELEASE="\$release" VITE_APP_VERSION="\$release" npm run build/);
  assert.match(stages[2], /COPY --from=release-meta \/release \/app\/server\/\.release/);
  assert.match(stages[2], /COPY --from=release-meta \/release-metadata\.json \/app\/server\/\.release-metadata\.json/);
});

test('runtime privileges, legacy-volume ownership, startup and readiness contracts remain intact', () => {
  assert.match(stages[2], /RUN mkdir -p \/app\/server\/uploads \/app\/server\/runtime\/web-assets \\\n\s+\/app\/server\/runtime\/uploads \/tmp \\\n\s+&& chown -R node:node \/app\nUSER node/);
  assert.match(stages[2], /ENTRYPOINT \["\/usr\/bin\/dumb-init", "--", "sh", "scripts\/docker-entrypoint\.sh"\]/);
  assert.match(stages[2], /CMD \["sh", "scripts\/start-container\.sh"\]/);
  assert.match(stages[2], /curl -fsS "http:\/\/localhost:\$\{PORT:-5000\}\/ready"/);
});
