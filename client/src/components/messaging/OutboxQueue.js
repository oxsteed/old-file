/**
 * Slice J, item 93: offline outbox for messages typed while offline.
 *
 * Client-side only (D-1544): entries live in IndexedDB so a queued message
 * survives a reload, and flush on reconnect through the existing POST
 * endpoint. The same clientMessageId is reused on every attempt so a
 * retry can never double-send (the server dedupes on it).
 *
 * The queue core is storage-agnostic: the browser uses the IndexedDB
 * adapter, tests use the in-memory adapter. Both expose the same
 * { add, list, remove, clear } shape.
 */

const DB_NAME = 'oxsteed-msg-outbox';
const STORE_NAME = 'outbox';
const DB_VERSION = 1;

export function createMemoryStore() {
  const rows = new Map();
  let sequence = 0;
  return {
    async add(entry) {
      sequence += 1;
      const saved = { ...entry, id: entry.id || `mem-${sequence}` };
      rows.set(saved.id, saved);
      return saved.id;
    },
    async list() {
      return [...rows.values()].sort((a, b) => (a.queuedAt || 0) - (b.queuedAt || 0));
    },
    async remove(id) {
      rows.delete(id);
    },
    async clear() {
      rows.clear();
    },
  };
}

export function createIndexedDBStore(dbName = DB_NAME) {
  if (typeof indexedDB === 'undefined') {
    throw new Error('IndexedDB is not available');
  }
  const open = () => new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, DB_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB open failed'));
  });
  const run = async (mode, fn) => {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        const request = fn(store);
        tx.oncomplete = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('IndexedDB request failed'));
        tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
      });
    } finally {
      db.close();
    }
  };
  return {
    add(entry) {
      return run('readwrite', (store) => store.put(entry));
    },
    async list() {
      const rows = await run('readonly', (store) => store.getAll());
      return (Array.isArray(rows) ? rows : []).sort((a, b) => (a.queuedAt || 0) - (b.queuedAt || 0));
    },
    remove(id) {
      return run('readwrite', (store) => store.delete(id));
    },
    clear() {
      return run('readwrite', (store) => store.clear());
    },
  };
}

function createEntryId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `outbox_${Date.now()}_${Math.random().toString(36).slice(2)}`;
}

/**
 * FIFO outbox. `send` is the caller's transport: it receives one entry and
 * must resolve when the server accepts it, reject otherwise. A failed entry
 * stays queued and stops the flush so ordering is preserved.
 */
export class OutboxQueue {
  constructor(store, scope = null) {
    this.scope = scope;
    this.store = store;
    this.flushing = false;
    this.activeThreads = new Set();
    this.threadFlushes = new Map();
  }

  async enqueue({ conversationId, content, attachments = [], clientMessageId, tempId, metadata = null, replyToMessageId = null, replyTo = null }) {
    const entry = {
      id: createEntryId(),
      scope: this.scope,
      conversationId: String(conversationId),
      content: content || '',
      attachments: Array.isArray(attachments) ? attachments : [],
      clientMessageId: clientMessageId || createEntryId(),
      tempId: tempId || null,
      // D-2466: a queued send keeps its full payload. Dropping metadata
      // or the reply target turned a queued GIF/location/reply into a
      // different message on flush.
      metadata: metadata || null,
      replyToMessageId: replyToMessageId || null,
      replyTo: replyTo || null,
      queuedAt: Date.now(),
      attempts: 0,
    };
    await this.store.add(entry);
    return entry;
  }

  async listPending() {
    return (await this.store.list()).filter(entry => entry.scope === this.scope);
  }

  async count() {
    return (await this.listPending()).length;
  }

  async countFor(conversationId) {
    const pending = await this.listPending();
    return pending.filter((entry) => String(entry.conversationId) === String(conversationId)).length;
  }

  async flush(send) {
    if (this.flushing || this.activeThreads.size) return { sent: 0, remaining: await this.count(), skipped: true };
    this.flushing = true;
    try {
      const pending = await this.listPending();
      let sent = 0;
      for (const entry of pending) {
        if (entry.blocked) break;
        try {
          await send(entry);
        } catch {
          break;
        }
        await this.store.remove(entry.id);
        sent += 1;
      }
      return { sent, remaining: pending.length - sent, skipped: false };
    } finally {
      this.flushing = false;
    }
  }

  async listFor(conversationId) {
    return (await this.listPending()).filter(entry => String(entry.conversationId) === String(conversationId));
  }

  async resolveBlocked(conversationId, entryId, discard = false) {
    const key = String(conversationId);
    if (this.flushing || this.activeThreads.has(key)) return false;
    this.activeThreads.add(key);
    try {
      const [entry] = await this.listFor(key);
      if (!entry?.blocked || entry.id !== entryId) return false;
      if (discard) await this.store.remove(entry.id);
      else await this.store.add({ ...entry, blocked: false });
      return true;
    } finally {
      this.activeThreads.delete(key);
    }
  }

  // Independent conversation locks prevent slow thread A from starving B.
  // Rejected entries are persisted and stop this thread until explicitly
  // retried/discarded; transient errors leave it eligible for reconnect.
  async flushFor(conversationId, send) {
    const key = String(conversationId);
    const running = this.threadFlushes.get(key);
    if (running) {
      // Another producer may enqueue while this thread is already draining.
      // Wait, then re-read so nothing waits for a second reconnect.
      await running;
      return this.flushFor(conversationId, send);
    }
    if (this.flushing || this.activeThreads.has(key)) return { sent: 0, remaining: await this.countFor(key), skipped: true };
    this.activeThreads.add(key);
    const drain = async () => {
      const pending = await this.listFor(key);
      let sent = 0;
      for (const entry of pending) {
        if (entry.blocked) break;
        try {
          await send(entry);
        } catch (error) {
          if (error?.permanent) await this.store.add({ ...entry, blocked: true });
          break;
        }
        await this.store.remove(entry.id);
        sent += 1;
      }
      return { sent, remaining: pending.length - sent, skipped: false };
    };
    const run = drain();
    this.threadFlushes.set(key, run);
    try {
      return await run;
    } finally {
      this.activeThreads.delete(key);
      this.threadFlushes.delete(key);
    }
  }
}

// Keep existing unowned rows untouched. Never infer ownership from an
// open conversation, which both participants may use on a shared device.
export function outboxScope(userId, businessId) {
  return userId ? JSON.stringify([String(userId), businessId == null ? null : String(businessId)]) : null;
}

const browserQueues = new Map();
export function getBrowserOutboxQueue(userId, businessId) {
  const scope = outboxScope(userId, businessId);
  if (!scope || typeof indexedDB === 'undefined') return null;
  if (!browserQueues.has(scope)) browserQueues.set(scope, new OutboxQueue(createIndexedDBStore(), scope));
  return browserQueues.get(scope);
}

/** True when the browser reports an online connection. */
export function isOnline() {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

/**
 * Subscribe to connectivity changes. Returns an unsubscribe function.
 * No-ops outside a browser.
 */
export function subscribeConnection(onChange) {
  if (typeof window === 'undefined') return () => {};
  const handler = () => onChange(isOnline());
  window.addEventListener('online', handler);
  window.addEventListener('offline', handler);
  return () => {
    window.removeEventListener('online', handler);
    window.removeEventListener('offline', handler);
  };
}
