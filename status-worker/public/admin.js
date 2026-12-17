const result = document.querySelector('#result');
async function post(path, data) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const d = await r.json().catch(() => ({}));
  result.textContent = r.ok ? 'Published.' : (d.error || 'Failed');
  return d;
}
fetch('/api/admin/me').then(async (r) => {
  const d = await r.json();
  document.querySelector('#me').textContent = r.ok ? `Signed in as ${d.admin.email} (${d.admin.role})` : 'No Access identity. Admin is locked.';
});
const components = (form) => [...form.querySelectorAll('input[name=componentIds]:checked')].map((i) => i.value);
document.querySelector('#incident-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  post('/api/admin/incidents', { ...d, componentIds: components(e.target) });
});
document.querySelector('#update-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  post(`/api/admin/incidents/${encodeURIComponent(d.incidentId)}/updates`, d);
});
document.querySelector('#maintenance-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  d.startsAt = new Date(d.startsAt).toISOString();
  d.endsAt = new Date(d.endsAt).toISOString();
  post('/api/admin/maintenance', { ...d, componentIds: components(e.target) });
});
