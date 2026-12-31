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

  test('anonymous home, login and join previews stream complete HTML through Express', async () => {
    const express = require('express');
    const request = require('supertest');
    const { resetMocks } = require('./setup');
    const registry = require('../services/access/featureRegistry');
    const previous = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    resetMocks();
    try {
      await registry.getRegistry();
      const app = express();
      app.use(require('../middleware/securityHeaders'));
      app.use(require('../middleware/prerenderHelperProfile'));
      for (const route of ['/', '/login', '/join']) {
        const response = await request(app).get(`${route}?lang=en`);
        expect(response.status).toBe(200);
        expect(response.headers['x-accel-buffering']).toBe('no');
        expect(response.headers['transfer-encoding']).toBe('chunked');
        expect(response.headers['content-length']).toBeUndefined();
        expect(response.text).toContain('id="ox-public-preview"');
        expect(response.text).toContain('<script type="module"');
        expect(response.text.trim()).toMatch(/<\/html>$/);
      }
    } finally {
      process.env.NODE_ENV = previous;
    }
  });

  test('every prerender send site streams', () => {
    const middleware = fs.readFileSync(
      path.join(__dirname, '..', 'middleware', 'prerenderHelperProfile.js'),
      'utf8',
    );
    // Count actual return sites, independent of whitespace or whether the
    // HTML argument is a variable or a decorated expression. Keep the same
    // minimum and reject direct sends even with another argument spelling.
    expect(middleware).not.toMatch(/\bres\s*\.\s*send\s*\(/);
    const streamingReturns = middleware.match(/^\s*return\s+streamPrerenderHtml\s*\(\s*res\s*,\s*(?=\S)/gm) || [];
    expect(streamingReturns.length).toBeGreaterThanOrEqual(13);
  });
});
