// Keep persisted preference and rendered language at the last successful
// catalog selection. Pending intent is in memory only, so offline reloads
// do not require a language whose chunks never arrived.
export function createVerifiedLanguageSelection({ getVerified, readPreference, persist, load, commit, onFailure, deferUpdates }) {
  let revision = 0;
  let localPending = false;
  function supersede() { revision += 1; localPending = false; }
  function choose(code, source = 'local') {
    const current = ++revision;
    localPending = source === 'local';
    const active = () => current === revision;
    const storageStillMatches = () => source !== 'storage' || readPreference() === code;
    if (code === getVerified()) {
      if (source === 'local') persist(code);
      localPending = false;
      return Promise.resolve(true);
    }
    const release = deferUpdates();
    return Promise.resolve().then(() => load(code)).then(() => {
      if (!active() || !storageStillMatches()) return false;
      // Resources are verified before this synchronous display commit.
      commit(code);
      if (source !== 'storage') persist(code);
      return true;
    }).catch(() => {
      if (active() && storageStillMatches()) onFailure(code, source);
      return false;
    }).finally(() => {
      release();
      if (active()) localPending = false;
    });
  }
  return { choose, supersede, hasLocalPending: () => localPending };
}
