export const LOCALES = {
  en: { skip:'Skip to status', refresh:'Refresh', subscribe:'Subscribe', checking:'Checking', checkingTitle:'Checking core systems', autoRefresh:'Auto-refreshes every 60 seconds', components:'Components', incidents:'Incident history', maintenance:'Maintenance', developers:'Developers', support:'Support', subscribeTitle:'Get status updates', subscribeBody:'Incident and maintenance email only. No marketing. Double opt-in.', email:'Email', cancel:'Cancel', updated:'Last updated', stale:'Status checks are stale. Showing Unknown until checks recover. Last successful check:', noIncidents:'No incidents recorded yet. History starts at cutover.', noMaintenance:'No maintenance scheduled.', uptime:'90-day uptime', latency:'Latency p50 / p95 / p99', historySince:'History since', noData:'No data yet', operational:'Operational', degraded:'Degraded performance', partial_outage:'Partial outage', major_outage:'Major outage', maintenanceState:'Under maintenance', unknown:'Unknown', activeIncidents:'active incidents', nextMaintenance:'Next maintenance' },
  es: { skip:'Ir al estado', refresh:'Actualizar', subscribe:'Suscribirse', checking:'Comprobando', checkingTitle:'Comprobando sistemas principales', autoRefresh:'Se actualiza cada 60 segundos', components:'Componentes', incidents:'Historial de incidentes', maintenance:'Mantenimiento', developers:'Desarrolladores', support:'Soporte', subscribeTitle:'Recibir novedades', subscribeBody:'Solo incidentes y mantenimiento. Sin marketing. Doble confirmación.', email:'Correo', cancel:'Cancelar', updated:'Última actualización', stale:'Las comprobaciones están desactualizadas. Se muestra Desconocido. Última comprobación:', noIncidents:'Aún no hay incidentes. El historial empieza en la migración.', noMaintenance:'Sin mantenimiento programado.', uptime:'Disponibilidad 90 días', latency:'Latencia p50 / p95 / p99', historySince:'Historial desde', noData:'Sin datos aún', operational:'Operativo', degraded:'Rendimiento degradado', partial_outage:'Interrupción parcial', major_outage:'Interrupción mayor', maintenanceState:'En mantenimiento', unknown:'Desconocido', activeIncidents:'incidentes activos', nextMaintenance:'Próximo mantenimiento' },
  fr: { skip:'Aller au statut', refresh:'Actualiser', subscribe:"S'abonner", checking:'Vérification', checkingTitle:'Vérification des systèmes principaux', autoRefresh:'Actualisation toutes les 60 secondes', components:'Composants', incidents:'Historique des incidents', maintenance:'Maintenance', developers:'Développeurs', support:'Assistance', subscribeTitle:'Recevoir les mises à jour', subscribeBody:'Incidents et maintenance seulement. Aucun marketing. Double confirmation.', email:'E-mail', cancel:'Annuler', updated:'Dernière mise à jour', stale:'Les vérifications sont périmées. État inconnu affiché. Dernière vérification :', noIncidents:"Aucun incident enregistré. L'historique commence à la bascule.", noMaintenance:'Aucune maintenance prévue.', uptime:'Disponibilité 90 jours', latency:'Latence p50 / p95 / p99', historySince:'Historique depuis', noData:'Pas encore de données', operational:'Opérationnel', degraded:'Performance dégradée', partial_outage:'Panne partielle', major_outage:'Panne majeure', maintenanceState:'En maintenance', unknown:'Inconnu', activeIncidents:'incidents actifs', nextMaintenance:'Prochaine maintenance' },
  ht: { skip:'Ale nan estati', refresh:'Rafrechi', subscribe:'Enskri', checking:'N ap verifye', checkingTitle:'N ap verifye sistèm prensipal yo', autoRefresh:'Li rafrechi chak 60 segonn', components:'Konpozan', incidents:'Istorik ensidan', maintenance:'Antretyen', developers:'Devlopè', support:'Sipò', subscribeTitle:'Resevwa nouvèl estati', subscribeBody:'Ensidan ak antretyen sèlman. Pa gen maketing. Doub konfimasyon.', email:'Imèl', cancel:'Anile', updated:'Dènye mizajou', stale:'Verifikasyon yo ansyen. Nou montre Enkoni. Dènye verifikasyon:', noIncidents:'Pa gen ensidan anrejistre ankò. Istorik la kòmanse nan chanjman an.', noMaintenance:'Pa gen antretyen pwograme.', uptime:'Disponiblite 90 jou', latency:'Latans p50 / p95 / p99', historySince:'Istorik depi', noData:'Pa gen done ankò', operational:'Operasyonèl', degraded:'Pèfòmans bese', partial_outage:'Pàn pasyèl', major_outage:'Gwo pàn', maintenanceState:'An antretyen', unknown:'Enkoni', activeIncidents:'ensidan aktif', nextMaintenance:'Pwochen antretyen' },
  ar: { skip:'تخطي إلى الحالة', refresh:'تحديث', subscribe:'اشترك', checking:'جارٍ التحقق', checkingTitle:'جارٍ التحقق من الأنظمة الأساسية', autoRefresh:'يُحدَّث كل 60 ثانية', components:'المكونات', incidents:'سجل الحوادث', maintenance:'الصيانة', developers:'المطورون', support:'الدعم', subscribeTitle:'احصل على تحديثات الحالة', subscribeBody:'رسائل الحوادث والصيانة فقط. لا تسويق. تأكيد مزدوج.', email:'البريد الإلكتروني', cancel:'إلغاء', updated:'آخر تحديث', stale:'فحوصات الحالة قديمة. تُعرض حالة غير معروف. آخر فحص ناجح:', noIncidents:'لا حوادث مسجلة بعد. يبدأ السجل عند التحويل.', noMaintenance:'لا صيانة مجدولة.', uptime:'التوفر خلال 90 يومًا', latency:'زمن الاستجابة p50 / p95 / p99', historySince:'السجل منذ', noData:'لا بيانات بعد', operational:'يعمل', degraded:'أداء منخفض', partial_outage:'انقطاع جزئي', major_outage:'انقطاع كبير', maintenanceState:'قيد الصيانة', unknown:'غير معروف', activeIncidents:'حوادث نشطة', nextMaintenance:'الصيانة التالية' },
};

const $ = (s) => document.querySelector(s);
let locale = (typeof localStorage !== 'undefined' && localStorage.getItem('status-locale')) || 'en';
if (!LOCALES[locale]) locale = 'en';
const t = (k) => LOCALES[locale][k] || LOCALES.en[k] || k;
const esc = (s) => String(s ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
const fmt = (iso) => iso ? new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short' }).format(new Date(iso)) : t('noData');
const stateLabel = (s) => t(s === 'maintenance' ? 'maintenanceState' : s) || s;
const icon = (s) => ({ operational: '✓', degraded: '▲', partial_outage: '▲', major_outage: '✕', maintenance: '◆', unknown: '?' }[s] || '?');

function applyLocale() {
  document.documentElement.lang = locale;
  document.documentElement.dir = locale === 'ar' ? 'rtl' : 'ltr';
  $('#locale').value = locale;
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
}

async function load() {
  try {
    const res = await fetch('/api/v2/snapshot.json', { cache: 'no-store' });
    const snap = await res.json();
    $('#headline').textContent = snap.headline.title;
    $('#scope').textContent = snap.scope;
    $('#state-pill').innerHTML = `${icon(snap.headline.state)} <span class="state ${snap.headline.state}">${esc(stateLabel(snap.headline.state))}</span>`;
    $('#updated').textContent = `${t('updated')}: ${fmt(snap.updatedAt)}`;
    $('#incident-count').textContent = `${snap.incidents.length} ${t('activeIncidents')}`;
    $('#next-maintenance').textContent = snap.maintenance[0] ? `${t('nextMaintenance')}: ${fmt(snap.maintenance[0].startsAt)}` : t('noMaintenance');
    $('#formula').textContent = snap.uptimeFormula;
    const stale = $('#stale');
    stale.hidden = !snap.stale;
    if (snap.stale) stale.textContent = `${t('stale')} ${fmt(snap.updatedAt)}`;
    $('#components').innerHTML = snap.components.map((c) => `
      <article class="card">
        <p class="state ${c.state}">${icon(c.state)} ${esc(stateLabel(c.state))}</p>
        <h3>${esc(c.name)}</h3><p class="muted">${esc(c.description)}</p>
        <div class="bars" role="img" aria-label="${esc(c.name)} ${t('uptime')}: ${c.uptime90d ?? t('noData')}">
          ${c.bars.map((b) => `<i class="${b.state}" title="${b.day}: ${b.uptime ?? t('noData')}"></i>`).join('')}
        </div>
        <dl>
          <dt>${t('uptime')}</dt><dd>${c.uptime90d === null ? t('noData') : `${c.uptime90d}%`}</dd>
          <dt>${t('latency')}</dt><dd>${[c.latency.p50, c.latency.p95, c.latency.p99].map((v) => v === null ? '–' : `${v} ms`).join(' / ')}</dd>
          <dt>${t('historySince')}</dt><dd>${c.historySince || t('noData')}</dd>
        </dl>
      </article>`).join('');
    $('#incidents').innerHTML = snap.recentIncidents.length ? snap.recentIncidents.map((i) => `
      <article class="incident" id="incident-${esc(i.id)}"><h3>${esc(i.title)}</h3>
      <p class="muted">${esc(i.status)} · ${fmt(i.startedAt)}</p>
      ${i.updates.map((u) => `<p><strong>${esc(u.status)}</strong> ${fmt(u.at)}<br>${esc(u.body)}</p>`).join('')}
      ${i.postmortemUrl ? `<p><a href="${esc(i.postmortemUrl)}">Postmortem</a></p>` : ''}</article>`).join('')
      : `<p class="muted">${t('noIncidents')}</p>`;
    $('#maintenance').innerHTML = snap.maintenance.length ? snap.maintenance.map((m) => `
      <article class="maint" id="maintenance-${esc(m.id)}"><h3>${esc(m.title)}</h3>
      <p class="muted">${fmt(m.startsAt)} – ${fmt(m.endsAt)}</p><p>${esc(m.description)}</p></article>`).join('')
      : `<p class="muted">${t('noMaintenance')}</p>`;
  } catch (error) {
    console.error('status load failed', error);
    $('#headline').textContent = t('unknown');
    $('#state-pill').innerHTML = `? <span class="state unknown">${t('unknown')}</span>`;
    document.querySelectorAll('#components .state').forEach((el) => { el.className = 'state unknown'; el.textContent = `? ${t('unknown')}`; });
    $('#stale').hidden = false;
    $('#stale').textContent = t('stale');
  }
}

if (typeof document !== 'undefined' && $('#components')) {
  const savedTheme = localStorage.getItem('status-theme');
  document.documentElement.dataset.theme = savedTheme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  applyLocale(); load();
  let timer = setInterval(load, 60_000);
  document.addEventListener('visibilitychange', () => {
    clearInterval(timer);
    if (!document.hidden) { load(); timer = setInterval(load, 60_000); }
  });
  $('#refresh').addEventListener('click', load);
  $('#theme').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next; localStorage.setItem('status-theme', next);
  });
  $('#locale').addEventListener('change', (e) => { locale = e.target.value; localStorage.setItem('status-locale', locale); applyLocale(); load(); });
  const dialog = $('#subscribe-dialog');
  $('#subscribe-open').addEventListener('click', () => dialog.showModal());
  $('#subscribe-cancel').addEventListener('click', () => dialog.close());
  $('#subscribe-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const res = await fetch('/api/subscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: $('#subscribe-email').value }) });
    const data = await res.json().catch(() => ({}));
    $('#subscribe-result').textContent = data.message || data.error || '';
    if (res.ok) setTimeout(() => dialog.close(), 1200);
  });
}
