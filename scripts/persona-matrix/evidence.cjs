'use strict';

/**
 * Evidence report for a persona-matrix run (D-2533).
 *
 * One run produces one JSON receipt (machine-readable, for the
 * findings registry) and one Markdown summary (human-readable, for
 * the audit receipt). Both are redacted by construction: they carry
 * persona ids, scenario ids, paths, statuses, and failure reasons,
 * never passwords, tokens, cookies, or account emails. A report that
 * cannot be pasted into a receipt is a report nobody files.
 */

function summarize(report) {
  const byGroup = {};
  const byPersona = {};
  for (const r of report.results || []) {
    for (const [bucket, key] of [[byGroup, r.group], [byPersona, r.actor]]) {
      bucket[key] = bucket[key] || { total: 0, passed: 0, failed: 0 };
      bucket[key].total += 1;
      if (r.pass) bucket[key].passed += 1; else bucket[key].failed += 1;
    }
  }
  return { byGroup, byPersona };
}

function buildEvidence(report) {
  const { byGroup, byPersona } = summarize(report);
  return {
    kind: 'persona-matrix-evidence',
    version: 1,
    runId: report.runId,
    baseUrl: report.baseUrl,
    liveTarget: Boolean(report.liveTarget),
    groups: report.groups,
    startedAt: report.startedAt,
    finishedAt: report.finishedAt || null,
    summary: report.summary,
    byGroup,
    byPersona,
    loginFailures: (report.loginFailures || []).map((f) => ({
      personaId: f.personaId,
      // Login errors can echo a response body; keep only the status
      // shape, never the body.
      error: String(f.error || '').replace(/HTTP (\d+).*/s, 'HTTP $1'),
    })),
    findings: (report.results || [])
      .filter((r) => !r.pass)
      .map((r) => ({
        id: r.id, group: r.group, actor: r.actor, method: r.method,
        path: r.path, status: r.status, failures: r.failures, note: r.note,
      })),
    results: (report.results || []).map((r) => ({
      id: r.id, group: r.group, actor: r.actor, method: r.method,
      path: r.path, status: r.status, pass: r.pass, failures: r.failures,
    })),
  };
}

function evidenceMarkdown(evidence) {
  const lines = [
    `# Persona matrix evidence: ${evidence.runId}`,
    '',
    `- Target: ${evidence.baseUrl}${evidence.liveTarget ? ' (live, read-only)' : ' (local/test)'}`,
    `- Groups: ${Array.isArray(evidence.groups) ? evidence.groups.join(', ') : evidence.groups}`,
    `- Started: ${evidence.startedAt}`,
    `- Result: ${evidence.summary.passed}/${evidence.summary.total} passed, ${evidence.summary.failed} failed`,
    '',
    '## By group',
    '',
    '| Group | Passed | Failed |',
    '|---|---|---|',
    ...Object.entries(evidence.byGroup).map(([g, s]) => `| ${g} | ${s.passed} | ${s.failed} |`),
    '',
    '## By persona',
    '',
    '| Persona | Passed | Failed |',
    '|---|---|---|',
    ...Object.entries(evidence.byPersona).map(([p, s]) => `| ${p} | ${s.passed} | ${s.failed} |`),
    '',
    '## Findings',
    '',
  ];
  if (evidence.loginFailures.length === 0 && evidence.findings.length === 0) {
    lines.push('None. Every scenario passed for every persona.');
  }
  for (const f of evidence.loginFailures) {
    lines.push(`- LOGIN ${f.personaId}: ${f.error}`);
  }
  for (const f of evidence.findings) {
    lines.push(`- ${f.id} (${f.group}, ${f.actor}, ${f.method} ${f.path}, HTTP ${f.status}): ${f.failures.join('; ')}`);
  }
  lines.push('');
  return lines.join('\n');
}

function writeEvidence(report, dir) {
  const fs = require('fs');
  const path = require('path');
  const evidence = buildEvidence(report);
  fs.mkdirSync(dir, { recursive: true });
  const stamp = String(evidence.startedAt || new Date().toISOString()).replace(/[:.]/g, '-');
  const base = path.join(dir, `persona-matrix-${evidence.runId}-${stamp}`);
  const jsonPath = `${base}.json`;
  const markdownPath = `${base}.md`;
  fs.writeFileSync(jsonPath, `${JSON.stringify(evidence, null, 2)}\n`);
  fs.writeFileSync(markdownPath, evidenceMarkdown(evidence));
  return { evidence, jsonPath, markdownPath };
}

module.exports = { buildEvidence, evidenceMarkdown, writeEvidence, summarize };
