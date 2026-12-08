import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isImageAttachment,
  isSharedCartAttachment,
} from './messageAttachments.js';

// Slice H verification: the attachment-kind routing MessageAttachments.jsx
// renders (shared cart -> SharedCartCard, images -> lightbox figure,
// everything else -> file row). The routing predicate is the unit under
// test; the JSX branch itself was verified firsthand at
// MessageAttachments.jsx:42-43.

test('shared-cart attachments route to the cart card, never a file row', () => {
  assert.equal(isSharedCartAttachment({ type: 'shared_cart', url: 'https://example.test/cart/1' }), true);
  assert.equal(isSharedCartAttachment({ type: 'shared_cart', share_token: 'tok-1' }), true);
});

test('non-cart attachments do not route to the cart card', () => {
  assert.equal(isSharedCartAttachment({ type: 'image/jpeg', url: 'https://example.test/a.jpg' }), false);
  assert.equal(isSharedCartAttachment({ type: 'application/pdf', filename: 'quote.pdf' }), false);
  assert.equal(isSharedCartAttachment({ type: 'video/mp4', url: 'https://example.test/v.mp4' }), false);
  assert.equal(isSharedCartAttachment({}), false);
  assert.equal(isSharedCartAttachment(null), false);
  assert.equal(isSharedCartAttachment(undefined), false);
});

test('shared-cart attachments are not images, so they never open the lightbox', () => {
  const cart = { type: 'shared_cart', url: 'https://example.test/cart/1' };
  assert.equal(isImageAttachment(cart), false);
});
