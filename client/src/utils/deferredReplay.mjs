// Dependency-injected single-flight boundary for the optional recorder.
// The privacy predicate latches the document before enterClinicPrivacy
// invokes stop(); never attach a delayed module to a private document.
export function createReplayAttachment({ blocked, load, add }) {
  let replay, pending;
  function attach() {
    if (replay || pending || blocked()) return pending;
    pending = Promise.resolve().then(load).then(({ createReplay }) => {
      if (replay || blocked()) return;
      replay = createReplay();
      add(replay);
    }).catch(() => { /* optional failure cannot break error reporting */ })
      .finally(() => { pending = undefined; });
    return pending;
  }
  return { attach, stop: () => replay?.stop() };
}
