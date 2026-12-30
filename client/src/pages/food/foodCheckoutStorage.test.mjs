import test from 'node:test';
import assert from 'node:assert/strict';
import { foodCheckoutScope, loadCheckout, saveCheckout, clearCheckout, coordinateOrNull, persistableDraft, prepareGuestCartHandoff, consumeGuestCartHandoff } from './foodCheckoutStorage.js';
function storage() {
  const values = new Map();
  return { getItem: k => values.get(k) ?? null, setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k) };
}
globalThis.localStorage = storage();
globalThis.sessionStorage = storage();
const scope = (id, location='1') => foodCheckoutScope('r',location,id);
test('different accounts and restaurant locations cannot read each others drafts or tracking tokens', () => {
  const a = scope('d483b845-35b8-4131-8e71-0ffa7d8383e9'), b = scope('98f6676f-d901-432f-b80a-576092df0a0a');
  saveCheckout(a,'draft',{ guestName:'A',addressLine1:'Example A' });
  saveCheckout(a,'active',{ trackingToken:'A-token' });
  assert.equal(loadCheckout(a,'draft').addressLine1,'Example A');
  for (const other of [b,scope(null),scope('d483b845-35b8-4131-8e71-0ffa7d8383e9','2')]) {
    assert.equal(loadCheckout(other,'draft'),null);
    assert.equal(loadCheckout(other,'active'),null);
  }
  clearCheckout(a,'draft');
  assert.equal(loadCheckout(a,'draft'),null);
});
test('only explicit, one-time guest continuation transfers item choices', () => {
  const guest = scope(null), a = scope('A'), b=scope('B');
  saveCheckout(guest,'draft',{guestName:'guest',addressLine1:'private'});
  assert.equal(consumeGuestCartHandoff(a),null);
  prepareGuestCartHandoff(guest,[{id:'1',qty:2,notes:'private',name:'Item'}]);
  assert.equal(loadCheckout(guest,'draft'),null);
  const items=consumeGuestCartHandoff(a);
  assert.equal(items[0].qty,2);
  assert.equal(items[0].notes,'');
  assert.equal(consumeGuestCartHandoff(b),null);
});
test('completed/empty checkout does not recreate a draft; zero coordinates are valid', () => {
  assert.equal(persistableDraft([], 'cart'),false);
  assert.equal(persistableDraft([{}], 'confirmed'),false);
  assert.equal(persistableDraft([{}], 'details'),true);
  assert.equal(coordinateOrNull(null),null);
  assert.equal(coordinateOrNull(' '),null);
  assert.equal(coordinateOrNull('0'),0);
  assert.equal(coordinateOrNull(0),0);
});
