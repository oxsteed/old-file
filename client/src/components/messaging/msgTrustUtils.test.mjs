import test from 'node:test';
import assert from 'node:assert/strict';
import {
  containsLink,
  containsPaymentRequest,
  isScamRisk,
  detectContactDetails,
  stripContactDetails,
  containsMutedWord,
  countHiddenMessages,
} from './msgTrustUtils.js';

// Slice F items 53, 55, 57.

test('item 53: link from an unverified sender is a scam risk', () => {
  assert.equal(isScamRisk('Check this out https://example.com/deal', false), true);
  assert.equal(isScamRisk('Check this out https://example.com/deal', true), false);
  assert.equal(isScamRisk('Hello, when can you start?', false), false);
});

test('item 53: payment-request wording from an unverified sender is a scam risk', () => {
  for (const text of [
    'Please send money via wire transfer today',
    'Pay me with a gift card',
    'Send payment through Venmo',
    'Pay outside OxSteed to save the fee',
  ]) {
    assert.equal(containsPaymentRequest(text), true, text);
    assert.equal(isScamRisk(text, false), true, text);
    assert.equal(isScamRisk(text, true), false, text);
  }
  assert.equal(containsPaymentRequest('The quote is $185, payable in the app.'), false);
  assert.equal(containsLink('See www.example.com for photos'), true);
  assert.equal(containsLink('No links here'), false);
});

test('item 57: phone numbers and street addresses are detected', () => {
  const phone = detectContactDetails('Call me at (555) 123-4567 when you arrive.');
  assert.equal(phone.phone, true);
  assert.equal(phone.address, false);
  assert.equal(phone.hasContactDetails, true);

  const address = detectContactDetails('My address is 42 Maple Street, Apt 3.');
  assert.equal(address.phone, false);
  assert.equal(address.address, true);

  const clean = detectContactDetails('The sink is leaking under the kitchen counter.');
  assert.equal(clean.hasContactDetails, false);

  const short = detectContactDetails('Room 12 is ready at 3pm.');
  assert.equal(short.hasContactDetails, false);
});

test('item 57: keep-it-in-OxSteed strips the details and keeps the message', () => {
  assert.equal(
    stripContactDetails('Call me at (555) 123-4567 when you arrive.'),
    'Call me at when you arrive.'
  );
  assert.equal(
    stripContactDetails('I live at 42 Maple Street, come by tomorrow.'),
    'I live at , come by tomorrow.'
  );
  assert.equal(
    stripContactDetails('The sink is leaking, please bring a wrench.'),
    'The sink is leaking, please bring a wrench.'
  );
});

test('item 55: mute words hide matching messages case-insensitively', () => {
  assert.equal(containsMutedWord('This refund is urgent', ['refund']), true);
  assert.equal(containsMutedWord('This REFUND is urgent', ['refund']), true);
  assert.equal(containsMutedWord('All good, see you Tuesday', ['refund']), false);
  assert.equal(containsMutedWord('Hello', []), false);

  const messages = [
    { content: 'Please process the refund' },
    { content: 'See you tomorrow' },
    { content: 'Refund approved' },
  ];
  assert.equal(countHiddenMessages(messages, ['refund'], true), 2);
  assert.equal(countHiddenMessages(messages, ['refund'], false), 0);
  assert.equal(countHiddenMessages(messages, [], true), 0);
});
