// Generates server/validation/quickFields.js (CommonJS) from the shared
// browser module client/src/shared/quickFields.js so the keyword maps and
// derivation never drift. Run: node scripts/syncQuickFields.mjs
// The parity test (scripts/quickFields.test.mjs) fails when the generated
// copy is stale.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const source = path.join(root, 'client/src/shared/quickFields.js');
const target = path.join(root, 'server/validation/quickFields.js');

export function renderServerCopy(text) {
  const names = [];
  const body = text.replace(/^export (const|function) ([A-Za-z0-9_]+)/gm, (_m, kind, name) => {
    names.push(name);
    return `${kind} ${name}`;
  });
  return `'use strict';\n\n// GENERATED from client/src/shared/quickFields.js by\n// client/scripts/syncQuickFields.mjs. Do not edit by hand.\n\n${body}\nmodule.exports = {\n${names.map((n) => `  ${n},`).join('\n')}\n};\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.writeFileSync(target, renderServerCopy(fs.readFileSync(source, 'utf8')));
  console.log(`wrote ${path.relative(root, target)}`);
}
