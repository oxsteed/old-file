import { seedComponents } from './status.js';

// Store abstraction: D1 is the system of record, KV the published snapshot.
// MemoryStore backs tests and local preview before bindings exist; it never
// invents green state, components seed Unknown.
export class MemoryStore {
  constructor() {
    this.components = seedComponents();
    this.samples = []; this.rollups = []; this.incidents = []; this.maintenance = [];
    this.subscribers = []; this.webhooks = []; this.auditLog = []; this.notifications = [];
    this.heartbeats = {}; this.snapshot = null; this.thresholds = {}; this.vantageReports = [];
  }
  async getComponents() { return this.components; }
  async saveComponents(c) { this.components = c; }
  async addSample(s) {
    this.samples.push(s);
    if (s.rawState === 'unknown') return;
    const day = s.checkedAt.slice(0, 10);
    const existing = this.rollups.find((r) => r.componentId === s.componentId && r.day === day);
    if (existing) { existing.checks += 1; existing.failures += s.ok ? 0 : 1; }
    else this.rollups.push({ componentId: s.componentId, day, checks: 1, failures: s.ok ? 0 : 1 });
  }
  async recentSamples(componentId, limit = 120) {
    return this.samples.filter((s) => s.componentId === componentId).slice(-limit);
  }
  async getRollups(componentId) { return this.rollups.filter((r) => r.componentId === componentId); }
  async upsertRollup(r) {
    const i = this.rollups.findIndex((x) => x.componentId === r.componentId && x.day === r.day);
    if (i >= 0) this.rollups[i] = r; else this.rollups.push(r);
  }
  async listIncidents() { return [...this.incidents].sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt)); }
  async saveIncident(i) {
    const idx = this.incidents.findIndex((x) => x.id === i.id);
    if (idx >= 0) this.incidents[idx] = i; else this.incidents.push(i);
    return i;
  }
  async listMaintenance() { return [...this.maintenance].sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt)); }
  async saveMaintenance(m) {
    const idx = this.maintenance.findIndex((x) => x.id === m.id);
    if (idx >= 0) this.maintenance[idx] = m; else this.maintenance.push(m);
    return m;
  }
  async findSubscriberByBlind(blind) { return this.subscribers.find((s) => s.blindIndex === blind) || null; }
  async saveSubscriber(s) {
    const idx = this.subscribers.findIndex((x) => x.id === s.id);
    if (idx >= 0) this.subscribers[idx] = s; else this.subscribers.push(s);
    return s;
  }
  async listSubscribers() { return this.subscribers; }
  async saveWebhook(w) {
    const idx = this.webhooks.findIndex((x) => x.id === w.id);
    if (idx >= 0) this.webhooks[idx] = w; else this.webhooks.push(w);
    return w;
  }
  async listWebhooks() { return this.webhooks; }
  async audit(entry) { this.auditLog.push({ ...entry, at: new Date().toISOString() }); }
  async logNotification(n) { this.notifications.push({ ...n, at: new Date().toISOString() }); }
  async setHeartbeat(id, at) { this.heartbeats[id] = at; }
  async getHeartbeat(id) { return this.heartbeats[id] || null; }
  async publishSnapshot(s) { this.snapshot = s; }
  async getSnapshot() { return this.snapshot; }
  async getThresholds() { return this.thresholds; }
  async setThreshold(id, value) { this.thresholds[id] = value; }
  // Latest report per (vantage, component), bounded by the registry.
  async getVantageReports() { return this.vantageReports; }
  async saveVantageReport(report) {
    const i = this.vantageReports.findIndex(
      (r) => r.vantageId === report.vantageId && r.componentId === report.componentId);
    if (i >= 0) this.vantageReports[i] = report; else this.vantageReports.push(report);
    return report;
  }
  async listAudit(limit = 50) { return this.auditLog.slice(-limit).reverse(); }
  async listNotifications(limit = 50) { return this.notifications.slice(-limit).reverse(); }
  async allRollups() { return this.rollups; }
  // Retention (D-2806): raw samples expire after 35 days, daily rollups
  // after 400 days (13 months of honest history). Audit and notification
  // logs are kept; they answer "who did what" and "were subscribers told".
  async prune(now = new Date()) {
    const sampleCutoff = new Date(now.getTime() - 35 * 86400e3).toISOString();
    const rollupCutoff = new Date(now.getTime() - 400 * 86400e3).toISOString().slice(0, 10);
    const before = this.samples.length;
    this.samples = this.samples.filter((x) => x.checkedAt >= sampleCutoff);
    this.rollups = this.rollups.filter((r) => r.day >= rollupCutoff);
    return { samplesPruned: before - this.samples.length };
  }
}

// D1-backed store. JSON columns keep the schema small; subscriber PII
// columns only ever hold ciphertext and blind indexes.
export class D1Store extends MemoryStore {
  constructor(db, kv) { super(); this.db = db; this.kv = kv; }
  async kvGet(key) { return this.kv ? this.kv.get(key, 'json') : null; }
  async kvPut(key, value) { if (this.kv) await this.kv.put(key, JSON.stringify(value)); }
  async getComponents() {
    const row = await this.db.prepare("SELECT value FROM status_kv WHERE key='components'").first();
    return row ? JSON.parse(row.value) : seedComponents();
  }
  async saveComponents(c) {
    await this.db.prepare("INSERT INTO status_kv(key,value) VALUES('components',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .bind(JSON.stringify(c)).run();
  }
  async addSample(s) {
    await this.db.prepare('INSERT INTO probe_samples(component_id,ok,latency_ms,raw_state,checked_at) VALUES(?,?,?,?,?)')
      .bind(s.componentId, s.ok ? 1 : 0, s.latencyMs ?? null, s.rawState, s.checkedAt).run();
    if (s.rawState === 'unknown') return;
    const day = s.checkedAt.slice(0, 10);
    await this.db.prepare(`INSERT INTO daily_rollups(component_id,day,checks,failures) VALUES(?,?,1,?)
      ON CONFLICT(component_id,day) DO UPDATE SET checks=checks+1, failures=failures+excluded.failures`)
      .bind(s.componentId, day, s.ok ? 0 : 1).run();
  }
  async recentSamples(componentId, limit = 120) {
    const { results } = await this.db.prepare('SELECT latency_ms AS latencyMs, ok, checked_at AS checkedAt FROM probe_samples WHERE component_id=? ORDER BY checked_at DESC LIMIT ?')
      .bind(componentId, limit).all();
    return results.reverse();
  }
  async getRollups(componentId) {
    const { results } = await this.db.prepare('SELECT day, checks, failures FROM daily_rollups WHERE component_id=? ORDER BY day')
      .bind(componentId).all();
    return results;
  }
  async listIncidents() {
    const { results } = await this.db.prepare('SELECT data FROM incidents ORDER BY started_at DESC LIMIT 100').all();
    return results.map((r) => JSON.parse(r.data));
  }
  async saveIncident(i) {
    await this.db.prepare('INSERT INTO incidents(id,started_at,status,data) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, data=excluded.data')
      .bind(i.id, i.startedAt, i.status, JSON.stringify(i)).run();
    return i;
  }
  async listMaintenance() {
    const { results } = await this.db.prepare('SELECT data FROM maintenance ORDER BY starts_at DESC LIMIT 100').all();
    return results.map((r) => JSON.parse(r.data)).sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  }
  async saveMaintenance(m) {
    await this.db.prepare('INSERT INTO maintenance(id,starts_at,data) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
      .bind(m.id, m.startsAt, JSON.stringify(m)).run();
    return m;
  }
  async findSubscriberByBlind(blind) {
    const row = await this.db.prepare('SELECT data FROM subscribers WHERE blind_index=?').bind(blind).first();
    return row ? JSON.parse(row.data) : null;
  }
  async saveSubscriber(s) {
    await this.db.prepare('INSERT INTO subscribers(id,blind_index,data) VALUES(?,?,?) ON CONFLICT(blind_index) DO UPDATE SET data=excluded.data')
      .bind(s.id, s.blindIndex, JSON.stringify(s)).run();
    return s;
  }
  async listSubscribers() {
    const { results } = await this.db.prepare('SELECT data FROM subscribers LIMIT 10000').all();
    return results.map((r) => JSON.parse(r.data));
  }
  async saveWebhook(w) {
    await this.db.prepare('INSERT INTO webhooks(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
      .bind(w.id, JSON.stringify(w)).run();
    return w;
  }
  async listWebhooks() {
    const { results } = await this.db.prepare('SELECT data FROM webhooks LIMIT 1000').all();
    return results.map((r) => JSON.parse(r.data));
  }
  async audit(entry) {
    await this.db.prepare('INSERT INTO admin_audit(actor,action,detail,at) VALUES(?,?,?,?)')
      .bind(entry.actor, entry.action, JSON.stringify(entry.detail || {}), new Date().toISOString()).run();
  }
  async logNotification(n) {
    await this.db.prepare('INSERT INTO notification_log(kind,ref,detail,at) VALUES(?,?,?,?)')
      .bind(n.kind, n.ref || '', JSON.stringify(n.detail || {}), new Date().toISOString()).run();
  }
  async setHeartbeat(id, at) {
    await this.db.prepare("INSERT INTO status_kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .bind(`heartbeat:${id}`, JSON.stringify(at)).run();
  }
  async getHeartbeat(id) {
    const row = await this.db.prepare('SELECT value FROM status_kv WHERE key=?').bind(`heartbeat:${id}`).first();
    return row ? JSON.parse(row.value) : null;
  }
  async publishSnapshot(s) { await this.kvPut('snapshot', s); }
  async getSnapshot() { return this.kvGet('snapshot'); }
  async getThresholds() {
    const row = await this.db.prepare("SELECT value FROM status_kv WHERE key='thresholds'").first();
    return row ? JSON.parse(row.value) : {};
  }
  async setThreshold(id, value) {
    const all = await this.getThresholds(); all[id] = value;
    await this.db.prepare("INSERT INTO status_kv(key,value) VALUES('thresholds',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .bind(JSON.stringify(all)).run();
  }
  async getVantageReports() {
    const row = await this.db.prepare("SELECT value FROM status_kv WHERE key='vantage-reports'").first();
    return row ? JSON.parse(row.value) : [];
  }
  async saveVantageReport(report) {
    const all = await this.getVantageReports();
    const i = all.findIndex(
      (r) => r.vantageId === report.vantageId && r.componentId === report.componentId);
    if (i >= 0) all[i] = report; else all.push(report);
    await this.db.prepare("INSERT INTO status_kv(key,value) VALUES('vantage-reports',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .bind(JSON.stringify(all.slice(-200))).run();
    return report;
  }
  async listAudit(limit = 50) {
    const { results } = await this.db.prepare(
      'SELECT actor, action, detail, at FROM admin_audit ORDER BY id DESC LIMIT ?').bind(limit).all();
    return results.map((r) => ({ ...r, detail: safeJson(r.detail) }));
  }
  async listNotifications(limit = 50) {
    const { results } = await this.db.prepare(
      'SELECT kind, ref, detail, at FROM notification_log ORDER BY id DESC LIMIT ?').bind(limit).all();
    return results.map((r) => ({ ...r, detail: safeJson(r.detail) }));
  }
  async allRollups() {
    const { results } = await this.db.prepare(
      'SELECT component_id AS componentId, day, checks, failures FROM daily_rollups ORDER BY day').all();
    return results;
  }
  async prune(now = new Date()) {
    const sampleCutoff = new Date(now.getTime() - 35 * 86400e3).toISOString();
    const rollupCutoff = new Date(now.getTime() - 400 * 86400e3).toISOString().slice(0, 10);
    const r = await this.db.prepare('DELETE FROM probe_samples WHERE checked_at < ?')
      .bind(sampleCutoff).run();
    await this.db.prepare('DELETE FROM daily_rollups WHERE day < ?').bind(rollupCutoff).run();
    return { samplesPruned: r.meta?.changes ?? 0 };
  }
}

function safeJson(value) {
  try { return JSON.parse(value); } catch { return {}; }
}

export function makeStore(env) {
  if (env?.STATUS_DB) return new D1Store(env.STATUS_DB, env.STATUS_KV);
  return new MemoryStore();
}
