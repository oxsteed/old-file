'use strict';

// Dec 1 audit batch (B2, D-1133): the shared LIKE escaper.
const { escapeLikePattern, likeContains } = require('../utils/likeEscape');

test('escapes backslash, percent and underscore', () => {
  expect(escapeLikePattern('100%_x\\y')).toBe('100\\%\\_x\\\\y');
  expect(escapeLikePattern('plain')).toBe('plain');
  expect(escapeLikePattern('')).toBe('');
  expect(escapeLikePattern(null)).toBe('');
});

test('likeContains wraps the escaped term in % wildcards', () => {
  expect(likeContains('100%_x')).toBe('%100\\%\\_x%');
  expect(likeContains('plain')).toBe('%plain%');
  expect(likeContains(null)).toBe('%%');
});
