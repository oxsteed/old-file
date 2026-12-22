'use strict';

// D-2725 (brand streaming SSR, 2026-12-22): prerendered documents
// stream in three chunks instead of one buffered res.send, so the
// browser discovers head assets first, paints the SEO shell next, and
// only then waits on the script tail. The final bytes are identical
// to the buffered send; SEO shell content is never dropped for speed.
// Chunked transfer with proxy buffering disabled; no Content-Length.

function splitPrerenderHtml(html) {
  const value = String(html || '');
  const headEnd = value.indexOf('</head>');
  const scriptStart = value.lastIndexOf('<script type="module"');
  const tailStart = scriptStart > 0 ? scriptStart : value.lastIndexOf('</body>');
  if (headEnd === -1 || tailStart === -1 || tailStart <= headEnd) {
    return [value];
  }
  return [
    value.slice(0, headEnd + '</head>'.length),
    value.slice(headEnd + '</head>'.length, tailStart),
    value.slice(tailStart),
  ].filter((chunk) => chunk.length > 0);
}

function streamPrerenderHtml(res, html) {
  const chunks = splitPrerenderHtml(html);
  if (!res || typeof res.write !== 'function' || typeof res.end !== 'function' || res.headersSent) {
    return res.send(html);
  }
  if (typeof res.removeHeader === 'function') res.removeHeader('Content-Length');
  if (typeof res.set === 'function') res.set('X-Accel-Buffering', 'no');
  for (const chunk of chunks) res.write(chunk);
  res.end();
  return res;
}

module.exports = { splitPrerenderHtml, streamPrerenderHtml };
