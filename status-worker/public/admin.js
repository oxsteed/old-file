// Status admin: one overview load drives every panel. No manual incident
// ID typing (deleted in D-2804): incidents are picked from the real list,
// auto-drafts are confirmed or dismissed, thresholds and maintenance
// cancellation are first-class, and audit/notification logs are visible.
const result = typeof document !== 'undefined' ? document.querySelector('#result') : { textContent: '' };
const esc = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const fmt = (iso) => iso ? new Date(iso).toLocaleString() : 'never';

// Standard lifecycle lines in five locales (spec section 7 templates).
export const TEMPLATES = {
  en: 'We are investigating reports affecting this service. Next update within 30 minutes.',
  es: 'Estamos investigando informes que afectan este servicio. Próxima actualización en 30 minutos.',
  fr: 'Nous examinons les signalements affectant ce service. Prochaine mise à jour dans 30 minutes.',
  ht: 'N ap envestige rapò ki afekte sèvis sa a. Pwochen mizajou nan 30 minit.',
  ar: 'نحقق في البلاغات التي تؤثر على هذه الخدمة. التحديث التالي خلال 30 دقيقة.',
};

async function api(path, data, method = 'POST') {
  const r = await fetch(path, {
    method, headers: { 'content-type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const d = await r.json().catch(() => ({}));
  result.textContent = r.ok ? 'Done.' : (d.error || 'Failed');
  if (r.ok) await loadOverview();
  return d;
}

const componentsOf = (form) => [...form.querySelectorAll('input[name=componentIds]:checked')].map((i) => i.value);

async function loadOverview() {
  const r = await fetch('/api/admin/overview');
  if (!r.ok) {
    document.querySelector('#me').textContent = 'No Access identity. Admin is locked.';
    document.querySelector('#overview').innerHTML = '<p class="muted">Locked.</p>';
    return;
  }
  const d = await r.json();
  document.querySelector('#me').textContent = `Signed in as ${d.admin.email} (${d.admin.role})`;
  document.querySelector('#overview').innerHTML =
    `<ul>${d.components.map((c) => `<li><strong>${esc(c.name)}</strong>: ${esc(c.state)}`
      + ` (last check ${fmt(c.lastCheckedAt)}, raw ${esc(c.lastRawState || 'unknown')},`
      + ` degraded p95 ${c.degradedP95Ms ?? 'n/a'} ms)</li>`).join('')}</ul>`
    + `<p class="muted">Channels that can complete: email ${d.channels.email ? 'yes' : 'not configured'},`
    + ` SMS ${d.channels.sms ? 'yes' : 'not configured'}.</p>`;
  document.querySelector('#vantages').innerHTML = d.vantages.length
    ? `<ul>${d.vantages.map((v) => `<li><strong>${esc(v.label)}</strong>: ${esc(v.state)}`
      + `${v.stale ? ' (stale, no fresh report)' : ''}, ${v.componentsReporting} components,`
      + ` last report ${fmt(v.lastReportAt)}</li>`).join('')}</ul>`
    : '<p class="muted">No vantages registered.</p>';
  document.querySelector('#soak').innerHTML = d.soak.ready
    ? '<p>Seven-day soak complete for every component.</p>'
    : `<p>Not ready. Blockers:</p><ul>${d.soak.blockers.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>`;
  document.querySelector('#subscribers').innerHTML =
    `<p>Confirmed email ${d.subscribers.confirmedEmail}, confirmed SMS ${d.subscribers.confirmedSms},`
    + ` pending ${d.subscribers.pending}, unsubscribed ${d.subscribers.unsubscribed},`
    + ` webhooks ${d.webhooks.confirmed}. No export exists by design.</p>`
    + `<p>Delivery backlog: ${Number(d.notificationBacklog?.jobs || 0)} notice(s), ${Number(d.notificationBacklog?.failedRecipients || 0)} recipient retry(s).</p>`;

  const drafts = d.incidents.filter((i) => i.autoDraft);
  document.querySelector('#drafts').innerHTML = drafts.length ? drafts.map((i) => `
    <article class="incident"><h3>${esc(i.title)}</h3>
    <p class="muted">Detected ${fmt(i.startedAt)} · ${(i.componentIds || []).map(esc).join(', ')}</p>
    <label>Your update<textarea id="draft-body-${esc(i.id)}" rows="3" style="width:100%"></textarea></label>
    <div class="row">
      <button type="button" data-confirm-draft="${esc(i.id)}">Publish with my update</button>
      <button type="button" data-dismiss-draft="${esc(i.id)}">Dismiss</button>
    </div></article>`).join('') : '<p class="muted">None.</p>';
  document.querySelectorAll('[data-confirm-draft]').forEach((b) => b.addEventListener('click', () => {
    const id = b.dataset.confirmDraft;
    api(`/api/admin/incidents/${encodeURIComponent(id)}/confirm-draft`,
      { body: document.querySelector(`#draft-body-${CSS.escape(id)}`).value });
  }));
  document.querySelectorAll('[data-dismiss-draft]').forEach((b) => b.addEventListener('click', () => {
    api(`/api/admin/incidents/${encodeURIComponent(b.dataset.dismissDraft)}/dismiss-draft`, {});
  }));

  const open = d.incidents.filter((i) => !i.autoDraft && !i.dismissed);
  document.querySelector('#incident-select').innerHTML = open.length
    ? open.map((i) => `<option value="${esc(i.id)}">${esc(i.title)} (${esc(i.status)})</option>`).join('')
    : '<option value="">No incidents yet</option>';
  document.querySelectorAll('.component-boxes').forEach((box) => {
    box.innerHTML = d.components.map((c) =>
      `<label><input type="checkbox" name="componentIds" value="${esc(c.id)}"> ${esc(c.id)}</label>`).join(' ');
  });
  document.querySelector('#threshold-component').innerHTML = d.components
    .map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  document.querySelector('#maintenance-list').innerHTML = d.maintenance.length
    ? `<ul>${d.maintenance.map((m) => `<li><strong>${esc(m.title)}</strong> ${fmt(m.startsAt)} to ${fmt(m.endsAt)}`
      + `${m.cancelledAt ? ' (cancelled)' : ` <button type="button" data-cancel-maint="${esc(m.id)}">Cancel</button>`}</li>`).join('')}</ul>`
    : '<p class="muted">No maintenance scheduled.</p>';
  document.querySelectorAll('[data-cancel-maint]').forEach((b) => b.addEventListener('click', () => {
    api(`/api/admin/maintenance/${encodeURIComponent(b.dataset.cancelMaint)}/cancel`, {});
  }));
  document.querySelector('#audit').innerHTML = d.audit.length
    ? `<ul>${d.audit.map((a) => `<li>${fmt(a.at)} ${esc(a.actor)} ${esc(a.action)}</li>`).join('')}</ul>`
    : '<p class="muted">No admin actions yet.</p>';
  document.querySelector('#notifications').innerHTML = d.notifications.length
    ? `<ul>${d.notifications.map((n) => `<li>${fmt(n.at)} ${esc(n.kind)} ref ${esc(n.ref || '')}</li>`).join('')}</ul>`
    : '<p class="muted">No notifications sent yet.</p>';
}

if (typeof document !== 'undefined' && document.querySelector('#incident-form')) {
  loadOverview();
  document.querySelector('#template-insert').addEventListener('click', () => {
    const locale = document.querySelector('#template-locale').value;
    const area = document.querySelector('#incident-form textarea[name=body]');
    area.value = TEMPLATES[locale] || TEMPLATES.en;
  });
  document.querySelector('#incident-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    api('/api/admin/incidents', { ...d, componentIds: componentsOf(e.target) });
  });
  document.querySelector('#update-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    if (!d.postmortemUrl) delete d.postmortemUrl;
    api(`/api/admin/incidents/${encodeURIComponent(d.incidentId)}/updates`, d);
  });
  document.querySelector('#maintenance-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    d.startsAt = new Date(d.startsAt).toISOString();
    d.endsAt = new Date(d.endsAt).toISOString();
    api('/api/admin/maintenance', { ...d, componentIds: componentsOf(e.target) });
  });
  document.querySelector('#threshold-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    api(`/api/admin/thresholds/${encodeURIComponent(d.componentId)}`,
      { degradedP95Ms: Number(d.degradedP95Ms), secondAdminEmail: d.secondAdminEmail }, 'PATCH');
  });
}
