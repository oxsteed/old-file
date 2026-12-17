'use strict';
/**
 * Schema inventory derived from the checked-in migrations (the only SQL
 * directory server/migrate.js reads). Parses CREATE TABLE / ALTER TABLE
 * ADD|DROP|RENAME COLUMN / ALTER COLUMN TYPE / DROP TABLE / RENAME TO in
 * migration order (server/migrationOrder.js) and returns the final
 * table -> column -> type map. This is the input to the data
 * classification registry gate: a column that exists in migrations but
 * not in the registry fails the build.
 *
 * Deliberately a DDL parser, not a SQL engine: comments, string literals,
 * dollar-quoted bodies, and quoted identifiers are handled; DML is
 * ignored. CREATE TABLE ... AS / PARTITION OF carry no column list and
 * are recorded as tables with unknown columns so the gate can name them
 * instead of silently skipping them.
 */
const fs = require('fs');
const path = require('path');
const { sortMigrationFiles } = require('../migrationOrder');

/** Remove comments while preserving string/dollar-quoted content. */
function stripComments(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1] || '';
    if (ch === '-' && next === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
    } else if (ch === "'") {
      out += ch; i += 1;
      while (i < sql.length) {
        out += sql[i];
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { out += sql[i + 1]; i += 2; continue; }
          i += 1; break;
        }
        i += 1;
      }
    } else if (ch === '$') {
      const m = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        const stop = end === -1 ? sql.length : end + tag.length;
        out += sql.slice(i, stop);
        i = stop;
      } else { out += ch; i += 1; }
    } else {
      out += ch; i += 1;
    }
  }
  return out;
}

/** Split on semicolons outside strings, quoted idents, dollar quotes, parens depth 0 only for DDL list parsing elsewhere. */
function splitStatements(sql) {
  const statements = [];
  let current = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'") {
      current += ch; i += 1;
      while (i < sql.length) {
        current += sql[i];
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") { current += sql[i + 1]; i += 2; continue; }
          i += 1; break;
        }
        i += 1;
      }
    } else if (ch === '"') {
      current += ch; i += 1;
      while (i < sql.length && sql[i] !== '"') { current += sql[i]; i += 1; }
      if (i < sql.length) { current += sql[i]; i += 1; }
    } else if (ch === '$') {
      const m = /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/.exec(sql.slice(i));
      if (m) {
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        const stop = end === -1 ? sql.length : end + tag.length;
        current += sql.slice(i, stop);
        i = stop;
      } else { current += ch; i += 1; }
    } else if (ch === ';') {
      statements.push(current);
      current = '';
      i += 1;
    } else {
      current += ch; i += 1;
    }
  }
  if (current.trim()) statements.push(current);
  return statements;
}

/** Split a parenthesized DDL body on top-level commas. */
function splitTopLevel(body) {
  const parts = [];
  let depth = 0;
  let current = '';
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === "'") {
      current += ch; i += 1;
      while (i < body.length) {
        current += body[i];
        if (body[i] === "'") {
          if (body[i + 1] === "'") { current += body[i + 1]; i += 2; continue; }
          i += 1; break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(current);
      current = '';
    } else {
      current += ch;
    }
    i += 1;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function normalizeIdent(raw) {
  return String(raw || '').trim().replace(/^"|"$/g, '').toLowerCase();
}
function normalizeTableName(raw) {
  const parts = String(raw || '').trim().split('.').map(normalizeIdent).filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length === 1) return `public.${parts[0]}`;
  return parts.join('.');
}

const CONSTRAINT_STARTERS = new Set([
  'primary', 'foreign', 'unique', 'check', 'constraint', 'exclude', 'like',
]);
const TYPE_STOP_WORDS = new Set([
  'primary', 'not', 'null', 'default', 'references', 'unique', 'check',
  'generated', 'collate', 'constraint',
]);

function parseColumnDef(def) {
  const trimmed = def.trim();
  if (!trimmed) return null;
  const nameMatch = /^"?([A-Za-z_][A-Za-z0-9_]*)"?\s+([\s\S]+)$/.exec(trimmed);
  if (!nameMatch) return null;
  const name = nameMatch[1].toLowerCase();
  if (CONSTRAINT_STARTERS.has(name)) return null;
  const rest = nameMatch[2].trim();
  // Type is the leading run of type words / parenthesized precision / [].
  const typeTokens = [];
  const tokenRe = /"[^"]+"|[A-Za-z_][A-Za-z0-9_]*|\([^)]*\)|\[\]/g;
  let m;
  while ((m = tokenRe.exec(rest)) !== null) {
    const token = m[0];
    const lower = token.toLowerCase();
    if (typeTokens.length > 0 && TYPE_STOP_WORDS.has(lower)) break;
    if (typeTokens.length === 0 && TYPE_STOP_WORDS.has(lower)) break;
    typeTokens.push(lower);
    // Two-word types: double precision, timestamp with/without time zone,
    // time with/without time zone, bit varying, character varying.
    const joined = typeTokens.join(' ');
    if (/^(double precision|bit varying|character varying)$/.test(joined)) break;
    if (/^(timestamp|time) (with|without) time zone$/.test(joined)) break;
    if (typeTokens.length >= 1 && !/^(double|bit|character|timestamp|time)$/.test(joined)
      && !/^(timestamp|time) (with|without)$/.test(joined)
      && !/^(timestamp|time) (with|without) time$/.test(joined)) {
      // Allow a trailing precision "(n,m)" or "[]" after a simple type.
      const next = tokenRe.exec(rest);
      if (next && (/^\(/.test(next[0]) || next[0] === '[]')) typeTokens.push(next[0]);
      break;
    }
  }
  return { name, type: typeTokens.join(' ') || 'unknown' };
}

function applyStatement(tables, statement, sourceFile, warnings) {
  const sql = statement.trim();
  if (!sql) return;
  // DDL nested in DO-block control flow (IF ... THEN CREATE TABLE ...)
  // arrives mid-statement; recurse from the DDL keyword.
  if (!/^(CREATE|ALTER|DROP)\s+(TABLE|INDEX|SCHEMA|TYPE|EXTENSION|FUNCTION|TRIGGER|VIEW|SEQUENCE|POLICY|ROLE)/i.test(sql)) {
    const nested = /\b(CREATE\s+(?:TEMP(?:ORARY)?\s+|UNLOGGED\s+)?TABLE\b|ALTER\s+TABLE\b|DROP\s+TABLE\b)/i.exec(sql);
    if (nested) {
      applyStatement(tables, sql.slice(nested.index), sourceFile, warnings);
      return;
    }
  }
  let m = /^CREATE\s+(?:GLOBAL\s+|LOCAL\s+)?(?:TEMP(?:ORARY)?\s+|UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?("?[A-Za-z_][\w$]*"?(?:\s*\.\s*"?[A-Za-z_][\w$]*"?)?)\s*([\s\S]*)$/i.exec(sql);
  if (m) {
    const table = normalizeTableName(m[1].replace(/\s+/g, ''));
    const rest = m[2].trim();
    if (!tables.has(table)) tables.set(table, new Map());
    const columns = tables.get(table);
    if (rest.startsWith('(')) {
      // Find matching close paren.
      let depth = 0;
      let end = -1;
      for (let i = 0; i < rest.length; i += 1) {
        if (rest[i] === '(') depth += 1;
        if (rest[i] === ')') { depth -= 1; if (depth === 0) { end = i; break; } }
      }
      const body = end === -1 ? rest.slice(1) : rest.slice(1, end);
      for (const part of splitTopLevel(body)) {
        const col = parseColumnDef(part);
        if (col && !columns.has(col.name)) columns.set(col.name, col.type);
      }
    } else if (/^AS\b/i.test(rest) || /^PARTITION\s+OF\b/i.test(rest)) {
      warnings.push(`${sourceFile}: CREATE TABLE ${table} without column list (${rest.slice(0, 40)}...); columns unknown to inventory`);
      if (!columns.has('__unknown_columns__')) columns.set('__unknown_columns__', 'unknown');
    }
    return;
  }
  m = /^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?([\s\S]+)$/i.exec(sql);
  if (m) {
    for (const name of m[1].split(',').map((s) => s.trim().split(/\s+/)[0])) {
      const table = normalizeTableName(name);
      if (table) tables.delete(table);
    }
    return;
  }
  m = /^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?("?[A-Za-z_][\w$]*"?(?:\s*\.\s*"?[A-Za-z_][\w$]*"?)?)\s+([\s\S]+)$/i.exec(sql);
  if (m) {
    const table = normalizeTableName(m[1].replace(/\s+/g, ''));
    if (!tables.has(table)) tables.set(table, new Map());
    const columns = tables.get(table);
    for (const actionRaw of splitTopLevel(m[2])) {
      const action = actionRaw.trim();
      let a = /^ADD\s+COLUMN\s+(?:IF\s+NOT\s+EXISTS\s+)?([\s\S]+)$/i.exec(action);
      if (a) {
        const col = parseColumnDef(a[1]);
        if (col) columns.set(col.name, col.type);
        continue;
      }
      a = /^DROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?"?([A-Za-z_][A-Za-z0-9_]*)"?/i.exec(action);
      if (a) { columns.delete(a[1].toLowerCase()); continue; }
      a = /^RENAME\s+COLUMN\s+"?([A-Za-z_][A-Za-z0-9_]*)"?\s+TO\s+"?([A-Za-z_][A-Za-z0-9_]*)"?/i.exec(action);
      if (a) {
        const from = a[1].toLowerCase();
        const to = a[2].toLowerCase();
        if (columns.has(from)) { columns.set(to, columns.get(from)); columns.delete(from); }
        continue;
      }
      a = /^RENAME\s+TO\s+"?([A-Za-z_][A-Za-z0-9_]*)"?/i.exec(action);
      if (a) {
        const schema = table.split('.').slice(0, -1).join('.');
        const renamed = `${schema}.${a[1].toLowerCase()}`;
        tables.set(renamed, columns);
        tables.delete(table);
        continue;
      }
      a = /^ALTER\s+COLUMN\s+"?([A-Za-z_][A-Za-z0-9_]*)"?\s+(?:SET\s+DATA\s+)?TYPE\s+([\s\S]+)$/i.exec(action);
      if (a) {
        const col = parseColumnDef(`${a[1]} ${a[2]}`);
        if (col && columns.has(col.name)) columns.set(col.name, col.type);
        continue;
      }
      // ADD CONSTRAINT / indexes / defaults / RLS etc. carry no columns.
    }
  }
}

/**
 * Inline DO $tag$ ... $tag$ bodies so DDL guarded by IF NOT EXISTS checks
 * (information_schema probes) is inventoried. CREATE FUNCTION bodies stay
 * opaque: their inner statements are runtime logic, not schema.
 */
function unwrapDoBlocks(sql) {
  return sql.replace(/\bDO\s+(\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$)([\s\S]*?)\1/gi, '$2');
}

function inventoryFromSqlTexts(texts) {
  const tables = new Map();
  const warnings = [];
  for (const { name, sql } of texts) {
    for (const statement of splitStatements(unwrapDoBlocks(stripComments(sql)))) {
      applyStatement(tables, statement, name, warnings);
    }
  }
  // Drop the unknown-columns marker when real columns were later added.
  for (const columns of tables.values()) {
    if (columns.size > 1) columns.delete('__unknown_columns__');
  }
  return { tables, warnings };
}

function inventoryFromMigrations(migrationsDir = path.join(__dirname, '..', 'migrations')) {
  const files = sortMigrationFiles(
    fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')));
  const texts = files.map((name) => ({
    name,
    sql: fs.readFileSync(path.join(migrationsDir, name), 'utf8'),
  }));
  const { tables, warnings } = inventoryFromSqlTexts(texts);
  return { tables, warnings, migrationFiles: files };
}

module.exports = {
  inventoryFromMigrations,
  inventoryFromSqlTexts,
  _internals: { stripComments, splitStatements, splitTopLevel, parseColumnDef, normalizeTableName },
};
