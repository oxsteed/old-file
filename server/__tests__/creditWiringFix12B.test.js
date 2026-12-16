'use strict';
// Fix12 slice B (chat/kiosk/counter key planting), unit leg: scoped
// keys must separate kind, owner and entity while same
// kind+owner+entity+raw retries stay identical, and crafted raw
// keys spelling another operation's scoped key must never collide.
const {
  chatPayJournalKey,
  chatRefundJournalKey,
  chatRequestStoredKey,
  chatRequestMessageClientId,
  chatPayMessageClientId,
  chatRefundMessageClientId,
  legacyChatRequestMessageClientId,
} = require('../services/chatOxsteedCreditPayment');
const { kioskRedeemJournalKey } = require('../services/oxsteedCreditCardService');
const {
  SCREEN_ORDER_KEY_PREFIX,
  screenOrderKey,
} = require('../services/creditKioskCheckout');

const PAYER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const CONV = '33333333-3333-4333-8333-333333333333';
const CONV2 = '44444444-4444-4444-8444-444444444444';
const PURCHASE = '55555555-5555-4555-8555-555555555555';
const PARTNER = '66666666-6666-4666-8666-666666666666';
const RAW = 'food-order:123:oxsteed-credit';

describe('fix12 B chat journal key scoping', () => {
  test('chat pay separates payer and conversation; retry is stable', () => {
    const base = chatPayJournalKey(PAYER, CONV, RAW);
    expect(chatPayJournalKey(PAYER, CONV, RAW)).toBe(base);
    // UUID case spelling of the same payer/conversation dedupes.
    expect(chatPayJournalKey(PAYER.toUpperCase(), CONV.toUpperCase(), RAW)).toBe(base);
    expect(chatPayJournalKey(OTHER, CONV, RAW)).not.toBe(base);
    expect(chatPayJournalKey(PAYER, CONV2, RAW)).not.toBe(base);
    expect(base.startsWith('chat-op:pay:')).toBe(true);
    expect(base.length).toBeLessThanOrEqual(160);
    expect(base).not.toContain(RAW);
    // The planted deterministic key itself is never the journal key.
    expect(base).not.toBe(RAW);
  });

  test('chat refund separates provider and purchase, and from pay', () => {
    const base = chatRefundJournalKey(PAYER, PURCHASE, RAW);
    expect(chatRefundJournalKey(PAYER, PURCHASE, RAW)).toBe(base);
    expect(chatRefundJournalKey(OTHER, PURCHASE, RAW)).not.toBe(base);
    expect(chatRefundJournalKey(PAYER, CONV, RAW)).not.toBe(base);
    expect(base.startsWith('chat-op:refund:')).toBe(true);
    // Same raw key, same user: pay and refund kinds never collide.
    expect(chatPayJournalKey(PAYER, PURCHASE, RAW)).not.toBe(base);
  });

  test('crafted scoped-form raw keys cannot collide', () => {
    const pay = chatPayJournalKey(PAYER, CONV, RAW);
    expect(chatPayJournalKey(PAYER, CONV, pay)).not.toBe(pay);
    const refund = chatRefundJournalKey(PAYER, PURCHASE, RAW);
    expect(chatRefundJournalKey(PAYER, PURCHASE, refund)).not.toBe(refund);
    // Long keys differing only past any prefix stay distinct.
    const longKey = `k-${'b'.repeat(200)}`;
    expect(chatPayJournalKey(PAYER, CONV, `${longKey}-a`))
      .not.toBe(chatPayJournalKey(PAYER, CONV, `${longKey}-b`));
  });
});

describe('fix12 B payment request / tip key scoping', () => {
  test('stored keys separate kind, user and entity', () => {
    const payment = chatRequestStoredKey('payment', PAYER, CONV, RAW);
    const tip = chatRequestStoredKey('tip', PAYER, CONV, RAW);
    expect(payment).not.toBe(tip);
    expect(chatRequestStoredKey('payment', PAYER, CONV, RAW)).toBe(payment);
    expect(chatRequestStoredKey('payment', OTHER, CONV, RAW)).not.toBe(payment);
    expect(chatRequestStoredKey('payment', PAYER, CONV2, RAW)).not.toBe(payment);
    expect(payment.startsWith('chat-req:payment:')).toBe(true);
    expect(tip.startsWith('chat-req:tip:')).toBe(true);
    expect(payment.length).toBeLessThanOrEqual(160);
    expect(chatRequestStoredKey('payment', PAYER, CONV, payment)).not.toBe(payment);
  });

  test('message client ids separate kind, user and entity', () => {
    const payment = chatRequestMessageClientId('payment', PAYER, CONV, RAW);
    const tip = chatRequestMessageClientId('tip', PAYER, CONV, RAW);
    expect(payment).not.toBe(tip);
    expect(chatRequestMessageClientId('payment', PAYER, CONV, RAW)).toBe(payment);
    expect(chatRequestMessageClientId('payment', OTHER, CONV, RAW)).not.toBe(payment);
    expect(chatRequestMessageClientId('payment', PAYER, CONV2, RAW)).not.toBe(payment);
    const uuidShape = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    expect(payment).toMatch(uuidShape);
    expect(tip).toMatch(uuidShape);
    // Pay/refund card messages are distinct from request cards.
    expect(chatPayMessageClientId(PAYER, CONV, RAW)).not.toBe(payment);
    expect(chatRefundMessageClientId(PAYER, PURCHASE, RAW))
      .not.toBe(chatPayMessageClientId(PAYER, PURCHASE, RAW));
    // Legacy repair id keeps the pre-fix sha256(scope:raw) formula
    // and differs from the new kind-bound id.
    expect(legacyChatRequestMessageClientId(CONV, RAW)).toMatch(uuidShape);
    expect(legacyChatRequestMessageClientId(CONV, RAW)).not.toBe(payment);
  });
});

describe('fix12 B kiosk redeem key scoping', () => {
  test('separates device, partner and customer; retry is stable', () => {
    const base = kioskRedeemJournalKey(42, PARTNER, PAYER, RAW);
    expect(kioskRedeemJournalKey(42, PARTNER, PAYER, RAW)).toBe(base);
    expect(kioskRedeemJournalKey('42', PARTNER.toUpperCase(), PAYER.toUpperCase(), RAW)).toBe(base);
    expect(kioskRedeemJournalKey(43, PARTNER, PAYER, RAW)).not.toBe(base);
    expect(kioskRedeemJournalKey(42, CONV, PAYER, RAW)).not.toBe(base);
    expect(kioskRedeemJournalKey(42, PARTNER, OTHER, RAW)).not.toBe(base);
    expect(base.startsWith('kiosk-op:redeem:')).toBe(true);
    expect(base.length).toBeLessThanOrEqual(160);
    expect(base).not.toBe(RAW);
  });

  test('crafted kiosk-op:redeem:<hex> raw key cannot collide', () => {
    const base = kioskRedeemJournalKey(42, PARTNER, PAYER, RAW);
    // Spelling the exact scoped key as the raw key hashes elsewhere.
    expect(kioskRedeemJournalKey(42, PARTNER, PAYER, base)).not.toBe(base);
    const crafted = `kiosk-op:redeem:${'a'.repeat(64)}`;
    expect(kioskRedeemJournalKey(42, PARTNER, PAYER, crafted)).not.toBe(crafted);
    expect(kioskRedeemJournalKey(42, PARTNER, PAYER, crafted)).not.toBe(base);
  });
});

describe('fix12 B counter kiosk order key', () => {
  const ATTEMPT = '77777777-7777-4777-8777-777777777777';

  test('wraps the attempt UUID with the trusted device id', () => {
    expect(screenOrderKey(42, ATTEMPT)).toBe(`screen-kiosk:42:${ATTEMPT}`);
    expect(screenOrderKey(43, ATTEMPT)).not.toBe(screenOrderKey(42, ATTEMPT));
    // Case spelling of the same attempt dedupes.
    expect(screenOrderKey(42, ATTEMPT.toUpperCase())).toBe(screenOrderKey(42, ATTEMPT));
    expect(SCREEN_ORDER_KEY_PREFIX).toBe('screen-kiosk:');
  });

  test('rejects non-UUID attempts', () => {
    for (const bad of ['', 'not-a-uuid', 'screen-kiosk:42:x', null, undefined, 42]) {
      expect(() => screenOrderKey(42, bad))
        .toThrow(expect.objectContaining({ code: 'screen_kiosk_attempt_required' }));
    }
  });
});
