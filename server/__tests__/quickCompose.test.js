'use strict';

// Quick-create suggestions: keyword derivation, self-hosted AI merge rules
// (bounded text, in-list categories only, fallback on failure), menu and
// receipt parsing, and the voice flag that stays off without a self-hosted
// transcriber (security review F-04).

jest.mock('../services/localAiChat', () => ({
  isLocalAiConfigured: jest.fn(() => false),
  fetchLocalAiChat: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const localAi = require('../services/localAiChat');
const service = require('../services/quickComposeService');
const quickFields = require('../validation/quickFields');

beforeEach(() => {
  localAi.isLocalAiConfigured.mockReset().mockReturnValue(false);
  localAi.fetchLocalAiChat.mockReset();
});

describe('keyword derivation', () => {
  test('job text derives category, title, budget and keeps the full description', async () => {
    const text = 'Need someone to mow my lawn and trim the edges this week. Regular yard, budget $60.';
    const { fields, source } = await service.suggestFields({ domain: 'job', text });
    expect(source).toBe('keywords');
    expect(fields.category).toBe('lawn-mowing');
    expect(fields.title.length).toBeGreaterThanOrEqual(10);
    expect(fields.budget).toBe(60);
    expect(fields.description).toBe(text);
  });

  test.each([
    ["J'ai une fuite sous l'évier de la cuisine, il faut un plombier.", 'plumbing-general'],
    ['Necesito alguien para cortar el césped del jardín.', 'lawn-mowing'],
    ['Mwen bezwen yon moun pou koupe zèb nan lakou a.', 'lawn-mowing'],
    ['أحتاج سباك لإصلاح تسرب في المطبخ', 'plumbing-general'],
  ])('multilingual job keywords: %s', async (text, category) => {
    const { fields } = await service.suggestFields({ domain: 'job', text });
    expect(fields.category).toBe(category);
  });

  test('short titles fall back to "{category} request" so the 10-char rule is never relaxed', () => {
    const fields = quickFields.deriveQuickFields('job', 'Mow.', { categoryNames: { 'lawn-mowing': 'Lawn Mowing' } });
    expect(fields.title).toBe('Lawn Mowing request');
  });

  test('maintenance keeps the urgency enum and matches business categories', async () => {
    const { fields } = await service.suggestFields({
      domain: 'maintenance',
      text: 'Water is flooding the bathroom from under the toilet',
      options: { issueCategories: ['Plomberie', 'Électricité'], canonical: ['Plumbing', 'Electrical'] },
    });
    expect(fields.issue_category).toBe('Plomberie');
    expect(['emergency', 'urgent', 'normal', 'low']).toContain(fields.urgency);
    expect(fields.urgency).toBe('emergency');
  });

  test('rejects unknown domains and empty or oversized text', async () => {
    await expect(service.suggestFields({ domain: 'payroll', text: 'x' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.suggestFields({ domain: 'job', text: '   ' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(service.suggestFields({ domain: 'job', text: 'a'.repeat(4001) })).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('self-hosted AI enhancement', () => {
  test('accepts an in-list category and a bounded title', async () => {
    localAi.isLocalAiConfigured.mockReturnValue(true);
    localAi.fetchLocalAiChat.mockResolvedValue({ ok: true, reply: '{"title":"Weekly lawn mowing and edging","category":"landscaping"}' });
    const { fields, source } = await service.suggestFields({ domain: 'job', text: 'grass is too long, need it cut', options: { allowed: ['lawn-mowing', 'landscaping'] } });
    expect(source).toBe('ai');
    expect(fields.title).toBe('Weekly lawn mowing and edging');
    expect(fields.category).toBe('landscaping');
    expect(localAi.fetchLocalAiChat.mock.calls[0][1]).toMatchObject({ format: 'json' });
  });

  test('ignores categories outside the allowed list and over-long titles', async () => {
    localAi.isLocalAiConfigured.mockReturnValue(true);
    localAi.fetchLocalAiChat.mockResolvedValue({ ok: true, reply: JSON.stringify({ title: 'x'.repeat(400), category: 'crypto-trading' }) });
    const { fields } = await service.suggestFields({ domain: 'job', text: 'please mow my lawn this weekend', options: { allowed: ['lawn-mowing'] } });
    expect(fields.category).toBe('lawn-mowing');
    expect(fields.title.length).toBeLessThanOrEqual(255);
  });

  test('falls back to keywords on model failure or bad JSON', async () => {
    localAi.isLocalAiConfigured.mockReturnValue(true);
    localAi.fetchLocalAiChat.mockResolvedValueOnce({ ok: false, error: 'provider timeout' });
    expect((await service.suggestFields({ domain: 'job', text: 'fix my leaking sink' })).source).toBe('keywords');
    localAi.fetchLocalAiChat.mockResolvedValueOnce({ ok: true, reply: 'not json' });
    const result = await service.suggestFields({ domain: 'job', text: 'fix my leaking sink' });
    expect(result.source).toBe('keywords');
    expect(result.fields.category).toBe('plumbing-general');
  });

  test('guests never reach the model through the route', async () => {
    localAi.isLocalAiConfigured.mockReturnValue(true);
    const app = express();
    app.use(express.json());
    app.use('/api/quick-compose', require('../routes/quickCompose'));
    app.use((err, _req, res, _next) => res.status(err.statusCode || 500).json({ error: err.message }));
    const res = await request(app).post('/api/quick-compose/suggest').send({ domain: 'job', text: 'mow my lawn this week please' });
    expect(res.status).toBe(200);
    expect(res.body.source).toBe('keywords');
    expect(localAi.fetchLocalAiChat).not.toHaveBeenCalled();
  });
});

describe('menu and receipt parsing', () => {
  test('pasted menu text becomes reviewable items', async () => {
    const result = await service.parseMenu({ text: 'Starters\nGarlic bread 5.50\nWings ..... $12\n  crispy\nMains:\nBurger 14' });
    expect(result.reviewRequired).toBe(true);
    expect(result.items).toEqual([
      { name: 'Garlic bread', price: 5.5, category: 'Starters', description: '' },
      { name: 'Wings', price: 12, category: 'Starters', description: 'crispy' },
      { name: 'Burger', price: 14, category: 'Mains', description: '' },
    ]);
  });

  test('photos need the self-hosted vision model', async () => {
    const file = { buffer: Buffer.from('img'), mimetype: 'image/png' };
    await expect(service.parseMenu({ file })).rejects.toMatchObject({ statusCode: 503 });
    localAi.isLocalAiConfigured.mockReturnValue(true);
    localAi.fetchLocalAiChat.mockResolvedValue({ ok: true, reply: '{"items":[{"name":"Tacos","price":"$9.50","category":"Mains"},{"name":""}]}' });
    const result = await service.parseMenu({ file });
    expect(result.items).toEqual([{ name: 'Tacos', price: 9.5, category: 'Mains', description: '' }]);
    const content = localAi.fetchLocalAiChat.mock.calls[0][0][1].content;
    expect(content[1].image_url.url).toMatch(/^data:image\/png;base64,/);
  });

  test('receipt text finds vendor, total and date', async () => {
    const result = await service.parseReceipt({ text: 'HOME DEPOT\n12/03/2026\nSubtotal 19.99\nTOTAL 21.59' });
    expect(result).toMatchObject({ vendor: 'HOME DEPOT', amount: 21.59, date: '2026-12-03' });
  });
});

describe('voice flag', () => {
  test('stays off while no self-hosted transcriber exists, even when requested', () => {
    expect(service.quickComposeConfig({ QUICK_COMPOSE_VOICE: 'on' }).voice).toBe(false);
  });
});
