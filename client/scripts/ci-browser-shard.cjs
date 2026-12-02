#!/usr/bin/env node
'use strict';
// Splits client/scripts/*.browser-check.cjs across parallel CI jobs.
//   node scripts/ci-browser-shard.cjs <shard 1..total> <total>
// prints that shard's files (paths relative to client/), one per line.
//
// Files are assigned greedily, longest first, to the least loaded shard using
// the measured durations in browser-check-durations.json (seconds; refresh
// when files change a lot). A file with no measurement gets the median, so a
// newly added check is always assigned to exactly one shard and never dropped:
// ciBrowserShards.test.mjs fails if any file is missing or duplicated.
const fs = require('node:fs');
const path = require('node:path');

const scriptsDir = __dirname;
const DURATIONS_FILE = path.join(scriptsDir, 'browser-check-durations.json');

function listBrowserChecks(dir = scriptsDir) {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.browser-check.cjs')).sort();
}

function loadDurations(file = DURATIONS_FILE) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}

function assignShards(files, durations, total) {
  if (!Number.isInteger(total) || total < 1) throw new Error(`invalid shard total: ${total}`);
  const known = files.map((f) => durations[f]).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  const fallback = known.length ? known[Math.floor(known.length / 2)] : 1;
  const weighted = files
    .map((file) => ({ file, weight: Number.isFinite(durations[file]) ? durations[file] : fallback }))
    .sort((a, b) => b.weight - a.weight || (a.file < b.file ? -1 : 1));
  const shards = Array.from({ length: total }, () => ({ load: 0, files: [] }));
  for (const item of weighted) {
    const target = shards.reduce((best, s) => (s.load < best.load ? s : best), shards[0]);
    target.files.push(item.file);
    target.load += item.weight;
  }
  return shards.map((s) => ({ load: s.load, files: s.files.sort() }));
}

module.exports = { listBrowserChecks, loadDurations, assignShards };

if (require.main === module) {
  const shard = Number(process.argv[2]);
  const total = Number(process.argv[3]);
  if (!Number.isInteger(shard) || shard < 1 || shard > total) {
    console.error('usage: ci-browser-shard.cjs <shard 1..total> <total>');
    process.exit(2);
  }
  const files = listBrowserChecks();
  const plan = assignShards(files, loadDurations(), total);
  const mine = plan[shard - 1];
  console.error(`shard ${shard}/${total}: ${mine.files.length} of ${files.length} files, ~${Math.round(mine.load)}s estimated`);
  for (const f of mine.files) console.log(`scripts/${f}`);
}
