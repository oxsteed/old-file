const TTL = 2 * 60 * 60 * 1000;

// An account UUID is opaque; session-local guests never share an account's
// saved details. Legacy restaurant-only drafts/tokens are deliberately not
// read, because their original owner cannot be established.
export function foodCheckoutScope(restaurantId, locationId, accountId) {
  return JSON.stringify([String(restaurantId), String(locationId || 'default'), accountId == null ? null : String(accountId)]);
}
function storageFor(scope) {
  return JSON.parse(scope)[2] === null ? sessionStorage : localStorage;
}
function key(scope, kind) { return `ox.food.v2.${kind}.${scope}`; }
export function loadCheckout(scope, kind) {
  if (!scope) return null;
  try {
    const storage = storageFor(scope);
    const raw = storage.getItem(key(scope, kind));
    const entry = raw && JSON.parse(raw);
    if (!entry || !Number.isFinite(Number(entry.at)) || Date.now() - Number(entry.at || 0) > TTL) {
      storage.removeItem(key(scope, kind));
      return null;
    }
    return entry;
  } catch { return null; }
}
export function saveCheckout(scope, kind, entry) {
  if (!scope) return;
  try { storageFor(scope).setItem(key(scope, kind), JSON.stringify({ ...entry, at: Date.now() })); }
  catch { /* browsing still works if storage unavailable */ }
}
export function clearCheckout(scope, kind) {
  if (!scope) return;
  try { storageFor(scope).removeItem(key(scope, kind)); }
  catch { /* non-fatal */ }
}
export function persistableDraft(cartItems, cartStep) {
  return cartItems.length > 0 && cartStep !== 'confirmed';
}
export function coordinateOrNull(value) {
  return !['number','string'].includes(typeof value) || String(value).trim() === '' || !Number.isFinite(Number(value)) ? null : Number(value);
}
// Explicit guest continuation transfers item choices only, not contact,
// address, notes or payment details. Consume once in the same browser tab.
export function prepareGuestCartHandoff(guestScope, cartItems) {
  if (!guestScope || JSON.parse(guestScope)[2] !== null || !cartItems.length) return;
  saveCheckout(guestScope, 'handoff', {
    cartItems: cartItems.map(({id, menuItemId, name, creditCategory, unitCents, qty, photoGrad, image, modifierIds, modifierNames}) =>
      ({id, menuItemId, name, creditCategory, unitCents, qty, photoGrad, image, modifierIds, modifierNames, notes: ''})),
  });
  clearCheckout(guestScope, 'draft');
}
export function consumeGuestCartHandoff(accountScope) {
  if (!accountScope) return null;
  const [restaurantId, locationId, accountId] = JSON.parse(accountScope);
  if (accountId == null) return null;
  const guestScope = foodCheckoutScope(restaurantId, locationId, null);
  const saved = loadCheckout(guestScope, 'handoff');
  clearCheckout(guestScope, 'handoff');
  return saved && Date.now() - saved.at <= 10 * 60 * 1000 ? saved.cartItems : null;
}
