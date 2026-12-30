// A denied/missing Clipboard API is not a successful copy. Offer the
// already-authorized link for manual selection; never re-run its mutation.
export async function copyOrSelect(value, { clipboard = globalThis.navigator?.clipboard, select, fallback } = {}) {
  try {
    if (!clipboard?.writeText) throw Error('Clipboard unavailable');
    await clipboard.writeText(value);
    return true;
  } catch {
    if (select) select();
    else fallback?.(value);
    return false;
  }
}
