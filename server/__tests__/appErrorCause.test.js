'use strict';

// Sentry BACKEND-40..48: Learn 500s arrived as bare AppErrors; the root
// cause must chain for Sentry/logs and never serialize to clients.
const fs = require('fs');
const path = require('path');
const AppError = require('../utils/appError');

test('AppError chains cause and strips it from client JSON', () => {
  const cause = new Error('column "x" does not exist');
  const err = new AppError('Failed to list programs', 500, 'list_programs_failed', { cause });
  expect(err.cause).toBe(cause);
  const json = err.toJSON();
  expect(json.fields).toBeUndefined();
  expect(JSON.stringify(json)).not.toMatch(/does not exist/);
});

test('every Learn 500 AppError attaches its cause', () => {
  for (const file of ['learnController.js', 'learnerController.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'controllers', file), 'utf8');
    const sites = src.match(/new AppError\('[^']*', 500, '[^']*'[^)]*\)/g) || [];
    expect(sites.length).toBeGreaterThan(0);
    for (const site of sites) expect(site).toMatch(/cause: err/);
  }
});
