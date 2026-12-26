// Small, synchronous trigger used by the shared Navbar. Keep the actual
// palette UI in its interaction-loaded module, outside startup.
// UI gaps item 11: the palette was hotkey-only. Navbar trigger buttons
// dispatch this event; both palette variants listen, so the same button
// opens the palette in the client and admin shells.
export function openCommandPalette() {
  window.dispatchEvent(new CustomEvent('oxsteed:open-command-palette'));
}
