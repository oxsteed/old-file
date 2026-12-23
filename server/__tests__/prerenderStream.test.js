'use strict';

/**
 * D-2725 (2026-12-22): prerendered documents stream head, shell, then
 * script tail, byte-identical to the buffered send.
 */

const fs = require('fs');
const path = require('path');
const { splitPrerenderHtml, streamPrerenderHtml } = require('../utils/prerenderStream');

const HTML = '<!doctype html><html lang="en"><head><title>T</title>'
  + '<link rel="stylesheet" href="/assets/app.css"></head>'
  + '<body><div id="oxsteed-splash"></div>'
  + '<div id="root"><main id="ssr-shell"><h1>Shell</h1></main></div>'
  + '<script type="module" src="/assets/app.js"></script></body></html>';

describe('prerender streaming (D-2725)', () => {
  test('splits head, shell body and script tail in order', () => {
    const chunks = splitPrerenderHtml(HTML);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toContain('<title>T</title>');
    expect(chunks[0].endsWith('</head>')).toBe(true);
    expect(chunks[1]).toContain('id="ssr-shell"');
    expect(chunks[1]).not.toContain('<script');
    expect(chunks[2]).toContain('<script type="module"');
    expect(chunks.join('')).toBe(HTML);
  });

  test('streams chunks, disables proxy buffering, drops Content-Length', () => {
    const writes = [];
    const headers = {};
    const res = {
      headersSent: false,
      set: (name, value) => { headers[name] = value; },
      removeHeader: (name) => { headers[name] = undefined; },
      write: (chunk) => writes.push(chunk),
      end: jest.fn(),
      send: jest.fn(),
    };
    streamPrerenderHtml(res, HTML);
    expect(writes).toHaveLength(3);
    expect(writes.join('')).toBe(HTML);
    expect(headers['X-Accel-Buffering']).toBe('no');
    expect(headers['Content-Length']).toBeUndefined();
    expect(res.end).toHaveBeenCalledTimes(1);
    expect(res.send).not.toHaveBeenCalled();
  });

  test('falls back to a single send when streaming is unavailable', () => {
    const res = { headersSent: true, send: jest.fn() };
    streamPrerenderHtml(res, HTML);
    expect(res.send).toHaveBeenCalledWith(HTML);
    expect(splitPrerenderHtml('<p>fragment</p>')).toEqual(['<p>fragment</p>']);
  });

  test('every prerender send site streams', () => {
    const middleware = fs.readFileSync(
      path.join(__dirname, '..', 'middleware', 'prerenderHelperProfile.js'),
      'utf8',
    );
    expect(middleware).not.toContain('res.send(html)');
    expect(middleware.match(/streamPrerenderHtml\(res, html\)/g).length).toBeGreaterThanOrEqual(13);
  });
});
