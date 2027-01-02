'use strict';

const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const dockerfile = readFileSync(path.join(__dirname, '..', 'Dockerfile'), 'utf8');
const stages = dockerfile.split(/^FROM /m).slice(1);
const stage = name => stages.find(s => s.split(/\r?\n/)[0].endsWith(' AS ' + name));
const instructions = (s) => s.split(/\r?\n/).filter((line) => /^(ARG|ENV|LABEL|RUN|COPY|WORKDIR|USER|ENTRYPOINT|CMD|HEALTHCHECK|EXPOSE)\b/.test(line));

test('runtime OS and root npm install are invariant, native ABI and release metadata preserved', () => {
  assert.equal(stages.length, 5);
  const base = stage('runtime-base'), deps = stage('server-deps'), runtime = stage('runtime');
  assert.ok(base.startsWith('node:24.24.0-alpine AS runtime-base'));
  assert.ok(stage('release-meta').startsWith('node:24.24.0-alpine AS release-meta'));
  assert.ok(stage('client-build').startsWith('node:24.24.0-alpine AS client-build'));
  assert.match(runtime,/^RUN node scripts\/verify-hybrid-tls-runtime\.cjs$/m);
  assert.ok(deps.startsWith('runtime-base AS server-deps'));
  assert.ok(runtime.startsWith('runtime-base AS runtime'));
  assert.deepEqual(instructions(deps), [
    'COPY server/package*.json server/',
    'WORKDIR /app/server',
    'RUN npm ci --omit=dev',
  ]);
  assert.match(base, /RUN apk add --no-cache dumb-init curl ffmpeg su-exec \\\n\s+&& \/usr\/bin\/ffmpeg -version >\/dev\/null \\\n\s+&& \/usr\/bin\/ffprobe -version >\/dev\/null/);
  assert.doesNotMatch(base + deps, /^(?:ARG|ENV) (?:SENTRY_RELEASE|COMMIT_SHA|SOURCE_COMMIT)/m);
  assert.ok(runtime.indexOf('COPY --from=server-deps --chown=node:node /app/server/ /app/server/') < runtime.indexOf('ARG SENTRY_RELEASE'));
  for (const key of ['SENTRY_RELEASE', 'COMMIT_SHA', 'SOURCE_COMMIT']) {
    assert.equal(instructions(runtime).filter(line => line === `ARG ${key}`).length, 1);
    assert.equal(instructions(runtime).filter(line => line === `ENV ${key}=\${${key}}`).length, 1);
  }
  assert.match(runtime, /LABEL org\.opencontainers\.image\.revision="\$\{SOURCE_COMMIT\}" \\\n\s+org\.opencontainers\.image\.version="\$\{SENTRY_RELEASE\}"/);
});

test('client dependency layer precedes release args and authoritative release file remains shared', () => {
  const client = instructions(stage('client-build'));
  assert.deepEqual(client.slice(0, client.indexOf('RUN npm ci') + 1), [
    'WORKDIR /app/client',
    'COPY client/package*.json ./',
    'RUN npm ci',
  ]);
  assert.match(stage('release-meta'), /COPY \. \.\nARG SENTRY_RELEASE/);
  assert.match(stage('release-meta'), /RUN node scripts\/build-release-metadata\.cjs/);
  assert.match(stage('client-build'), /COPY --from=release-meta \/release \/tmp\/oxsteed-release/);
  assert.match(stage('client-build'), /SENTRY_RELEASE="\$release" VITE_SENTRY_RELEASE="\$release" VITE_APP_VERSION="\$release" npm run build/);
  assert.match(stage('runtime'), /COPY --from=release-meta --chown=node:node \/release \/app\/server\/\.release/);
  assert.match(stage('runtime'), /COPY --from=release-meta --chown=node:node \/release-metadata\.json \/app\/server\/\.release-metadata\.json/);
});

test('all runtime file copies use final ownership and large recursive copy-up is removed', () => {
  const runtime = stage('runtime');
  assert.ok(instructions(runtime).filter(line => line.startsWith('COPY ')).every(line => line.includes('--chown=node:node')));
  assert.doesNotMatch(runtime, /chown\s+-R\b/);
  assert.ok(runtime.indexOf('&& chown node:node /app /app/server /app/server/uploads') < runtime.indexOf('COPY --from=server-deps'));
  for (const target of ['/app/server/runtime', '/app/server/runtime/web-assets', '/app/server/runtime/uploads',
    '/app/client/dist', '/app/client/src/i18n/locales', '/app/client/src/locales']) {
    assert.ok(runtime.includes(target));
  }
  assert.match(runtime, /^USER node$/m);
  assert.match(runtime, /ENTRYPOINT \["\/usr\/bin\/dumb-init", "--", "sh", "scripts\/docker-entrypoint\.sh"\]/);
  assert.match(runtime, /CMD \["sh", "scripts\/start-container\.sh"\]/);
  assert.match(runtime, /curl -fsS "http:\/\/localhost:\$\{PORT:-5000\}\/ready"/);
});
