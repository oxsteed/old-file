'use strict';
// Fix11 slice B (merchant boost journal key planting): boost
// fund/refund/close journal keys were global
// `boost-fund|boost-refund|boost-close:<rawKey>` with user-supplied
// or predictable default (boostId[:budget]) raw keys, so another
// owner could plant a victim key and block funding/adjust/close via
// the journal replay abort. Scoped keys must separate owner, entity
// and kind while same owner+entity+kind+raw retries stay identical,
// and crafted hashed-form raw keys must never collide.
const crypto = require('crypto');
const { boostOpJournalKey, journalKey } = require('../services/creditCashbackService');

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const BIZ = '33333333-3333-4333-8333-333333333333';
const BOOST = '44444444-4444-4444-8444-444444444444';

describe('fix11 B boost journal key scoping', () => {
  test('same raw key separates by owner, entity and kind; retry is stable', () => {
    const base = boostOpJournalKey('create', OWNER, BIZ, '2026-12-16-001');
    expect(boostOpJournalKey('create', OWNER, BIZ, '2026-12-16-001')).toBe(base);
    // UUID case spelling of the same owner/entity still dedupes.
    expect(boostOpJournalKey('create', OWNER.toUpperCase(), BIZ.toUpperCase(), '2026-12-16-001')).toBe(base);
    expect(boostOpJournalKey('create', OTHER, BIZ, '2026-12-16-001')).not.toBe(base);
    expect(boostOpJournalKey('create', OWNER, BOOST, '2026-12-16-001')).not.toBe(base);
    const kinds = ['create', 'increase', 'decrease', 'close']
      .map((kind) => boostOpJournalKey(kind, OWNER, BOOST, `${BOOST}:2000`));
    expect(new Set(kinds).size).toBe(4);
    // Scoped key fits the 160-char journal cap and passes journalKey
    // unchanged (walletMove applies journalKey on top).
    expect(base.length).toBeLessThanOrEqual(160);
    expect(journalKey(base)).toBe(base);
    expect(base).not.toContain('2026-12-16-001');
  });

  test('crafted hashed-form and scoped-form raw keys cannot collide', () => {
    const longKey = `k-${'b'.repeat(200)}`;
    const longScoped = boostOpJournalKey('increase', OWNER, BOOST, longKey);
    // Exact hashed spelling of the legacy long key.
    const craftedLegacy = `h:${crypto.createHash('sha256').update(`boost-fund:${longKey}`).digest('hex')}`;
    expect(boostOpJournalKey('increase', OWNER, BOOST, craftedLegacy)).not.toBe(longScoped);
    expect(boostOpJournalKey('increase', OWNER, BOOST, craftedLegacy))
      .not.toBe(journalKey(`boost-fund:${longKey}`));
    // Spelling another operation's scoped key as a raw key hashes
    // into a different scoped key.
    expect(boostOpJournalKey('increase', OWNER, BOOST, longScoped)).not.toBe(longScoped);
    // Long keys differing only past any prefix stay distinct.
    expect(boostOpJournalKey('increase', OWNER, BOOST, `${longKey}-a`))
      .not.toBe(boostOpJournalKey('increase', OWNER, BOOST, `${longKey}-b`));
  });
});
