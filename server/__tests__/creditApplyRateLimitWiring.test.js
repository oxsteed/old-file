'use strict';

// Email-audit batch B9 (D-1016): the participant apply endpoints are
// mounted directly in index.js, outside the credit router, so they must
// carry the router's mutation limiter and no-store headers explicitly.
// This wiring test reads the mount source and fails if a future edit
// drops either middleware from either mount.
const fs = require('fs');
const path = require('path');

const indexSource = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

function mountBlock(source, route) {
  const start = source.indexOf(route);
  expect(start).toBeGreaterThan(-1);
  return source.slice(start, source.indexOf(');', start));
}

test('B9: POST /participants/apply carries the mutation limiter and no-store headers', () => {
  const block = mountBlock(indexSource, "'/api/oxsteed-credit/participants/apply'");
  expect(block).toMatch('creditMutationLimiter');
  expect(block).toMatch('noStoreCreditResponse');
  expect(block).toMatch('rejectImpersonated');
});

test('B9: GET /participants/me carries the no-store headers', () => {
  const block = mountBlock(indexSource, "'/api/oxsteed-credit/participants/me'");
  expect(block).toMatch('noStoreCreditResponse');
});

test('B9: noStoreCreditResponse is exported by the credit router for the direct mounts', () => {
  const { noStoreCreditResponse } = require('../routes/oxsteedCredit');
  expect(typeof noStoreCreditResponse).toBe('function');
  const req = {};
  const res = { set: jest.fn() };
  const next = jest.fn();
  noStoreCreditResponse(req, res, next);
  expect(res.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  expect(res.set).toHaveBeenCalledWith('Pragma', 'no-cache');
  expect(next).toHaveBeenCalled();
});
