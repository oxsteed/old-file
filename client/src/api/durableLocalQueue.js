// Per-operation storage avoids overwriting actions appended while a replay is
// awaiting its acknowledgement. Legacy records are read in place and removed
// individually under the same replay lock after acknowledgement.
export function durableQueue(key, idField = 'id', storage = localStorage) {
  const prefix = key + ':entry:';
  const recordKey = entry => prefix + encodeURIComponent(entry[idField]);
  function legacyEntries() {
    const legacy = storage.getItem(key);
    if (!legacy) return [];
    const entries = JSON.parse(legacy);
    if (!Array.isArray(entries) || entries.some(entry => !entry[idField])) throw new Error('Invalid offline queue');
    return entries;
  }
  function list() {
    // No read-side migration: two tabs reading a legacy array must not
    // resurrect an entry already acknowledged by the exclusive replayer.
    const entries = new Map(legacyEntries().map(entry => [entry[idField], entry]));
    for (let i = 0; i < storage.length; i++) {
      const name = storage.key(i);
      if (name?.startsWith(prefix)) {
        const value = storage.getItem(name);
        if (value !== null) {
          const entry = JSON.parse(value);
          entries.set(entry[idField], entry);
        }
      }
    }
    return [...entries.values()].sort((a,b) => String(a.createdAt || a.queuedAt).localeCompare(String(b.createdAt || b.queuedAt)));
  }
  function put(entry) { storage.setItem(recordKey(entry), JSON.stringify(entry)); }
  function remove(entry) {
    // Only called under the replay lock. Preserve every other legacy
    // record; appends always use independent keys, even during this write.
    const legacy = legacyEntries();
    if (legacy.some(candidate => candidate[idField] === entry[idField])) {
      const remaining = legacy.filter(candidate => candidate[idField] !== entry[idField]);
      if (remaining.length) storage.setItem(key, JSON.stringify(remaining));
      else storage.removeItem(key);
    }
    storage.removeItem(recordKey(entry));
  }
  return { list, put, remove };
}

// Exclusive replay across tabs; browsers without Web Locks fail closed for
// replay rather than concurrently submitting queued operations. New actions
// can always be saved while a replay holds this lock.
export async function withQueueReplayLock(key, replay, busy) {
  if (!navigator.locks?.request) throw new Error('Offline replay requires cross-tab locking support');
  return navigator.locks.request(key, { ifAvailable: true }, lock => lock ? replay() : busy());
}
