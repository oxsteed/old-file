'use strict';

// Dec 1 audit batch (B2, D-1133): the one shared LIKE escaper for every
// user-supplied LIKE search. A search term must never widen into a
// wildcard: `\`, `%` and `_` are escaped, and every ILIKE using the
// result must carry `ESCAPE '\'` so the backslash is honored.
function escapeLikePattern(value) {
  return String(value ?? '').replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

function likeContains(value) {
  return `%${escapeLikePattern(value)}%`;
}

module.exports = { escapeLikePattern, likeContains };
