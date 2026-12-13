// One sticky bottom bar at a time (item 8/24, D-2092). A page with
// its own sticky action bar (mobile Book bar, food cart bar)
// registers it here while mounted; the persona action bar yields
// and does not render until the page bar unregisters.

const registered = new Set();
const listeners = new Set();

function notify() {
  for (const listener of listeners) listener(registered.size > 0);
}

export function registerStickyBar(id) {
  if (!id) return () => {};
  registered.add(id);
  notify();
  return () => {
    registered.delete(id);
    notify();
  };
}

export function hasPageStickyBar() {
  return registered.size > 0;
}

export function subscribeStickyBars(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
