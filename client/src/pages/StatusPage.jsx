import { useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock3, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';

const CHECKS = [
  { key: 'web', labelKey: 'statusPage.checkWebLabel', descKey: 'statusPage.checkWebDesc', url: '/health', critical: true },
  { key: 'api', labelKey: 'statusPage.checkApiLabel', descKey: 'statusPage.checkApiDesc', url: '/api/health', critical: true },
  { key: 'database', labelKey: 'statusPage.checkDatabaseLabel', descKey: 'statusPage.checkDatabaseDesc', url: '/api/health/probes/database', critical: true },
  { key: 'payments', labelKey: 'statusPage.checkPaymentsLabel', descKey: 'statusPage.checkPaymentsDesc', url: '/api/health/probes/payments', critical: false },
  { key: 'credit', labelKey: 'statusPage.checkCreditLabel', descKey: 'statusPage.checkCreditDesc', url: '/api/health/probes/credit', critical: false },
  { key: 'verify', labelKey: 'statusPage.checkVerifyLabel', descKey: 'statusPage.checkVerifyDesc', url: '/api/health/probes/verify', critical: false },
  { key: 'search', labelKey: 'statusPage.checkSearchLabel', descKey: 'statusPage.checkSearchDesc', url: '/api/health/probes/search-maps', critical: false },
  { key: 'disk', labelKey: 'statusPage.checkDiskLabel', descKey: 'statusPage.checkDiskDesc', url: '/api/health/probes/disk', critical: false },
];

const STATUS_META = {
  operational: { color: '#4ade80', icon: CheckCircle2, stateKey: 'statusPage.stateOperational', titleKey: 'statusPage.headlineOperationalTitle', messageKey: 'statusPage.headlineOperationalMessage' },
  degraded: { color: '#fdba74', icon: AlertTriangle, stateKey: 'statusPage.stateDegraded', titleKey: 'statusPage.headlineDegradedTitle', messageKey: 'statusPage.headlineDegradedMessage' },
  outage: { color: '#fca5a5', icon: XCircle, stateKey: 'statusPage.stateOutage', titleKey: 'statusPage.headlineOutageTitle', messageKey: 'statusPage.headlineOutageMessage' },
  unknown: { color: '#cbd5e1', icon: AlertTriangle, stateKey: 'statusPage.stateUnknown', titleKey: 'statusPage.headlineUnknownTitle', messageKey: 'statusPage.headlineUnknownMessage' },
  checking: { color: '#93c5fd', icon: RefreshCw, stateKey: 'statusPage.stateChecking', titleKey: 'statusPage.headlineCheckingTitle', messageKey: 'statusPage.headlineCheckingMessage' },
};

function classifyResult(response, payload) {
  const status = String(payload?.status || '').toLowerCase();
  // Payload truth first: unknown stays unknown, never green, never outage.
  if (status === 'unknown') return 'unknown';
  if (status === 'degraded') return 'degraded';
  if (status === 'critical') return 'outage';
  if (!response.ok) return response.status >= 500 ? 'outage' : 'degraded';
  if (status === 'ok' || status === 'healthy' || status === 'operational') return 'operational';
  return 'unknown';
}

function formatTimestamp(value, notCheckedYet, locale) {
  if (!value) return notCheckedYet;
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
  }).format(new Date(value));
}

function StatusBadge({ status }) {
  const { t } = useTranslation();
  const normalized = status || 'checking';
  const meta = STATUS_META[normalized] || STATUS_META.checking;
  const Icon = meta.icon;
  return (
    <span style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 8,
      borderRadius: 999,
      padding: '8px 12px',
      background: `${meta.color}14`,
      color: meta.color,
      fontWeight: 800,
      fontSize: 13,
      letterSpacing: '.01em',
      textTransform: 'capitalize',
    }}>
      <Icon size={16} />
      {t(meta.stateKey)}
    </span>
  );
}

export default function StatusPage() {
  const { t, i18n } = useTranslation();
  const [checks, setChecks] = useState(() => CHECKS.map((check) => ({
    ...check,
    status: 'checking',
    latencyMs: null,
    checkedAt: null,
    detail: null,
  })));
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [nowTick, setNowTick] = useState(Date.now());

  const overallStatus = useMemo(() => {
    if (lastUpdated && nowTick - new Date(lastUpdated).getTime() > 3 * 60 * 1000) return 'unknown';
    // D-2967: a known outage or degradation outranks checks still running;
    // the headline never says "checking" over a component already down.
    if (checks.some((check) => check.critical && check.status === 'outage')) return 'outage';
    if (checks.some((check) => check.status === 'degraded' || check.status === 'outage')) return 'degraded';
    if (checks.some((check) => check.status === 'checking')) return 'checking';
    if (checks.some((check) => check.status === 'unknown')) return 'unknown';
    return 'operational';
  }, [checks, lastUpdated, nowTick]);

  const overall = STATUS_META[overallStatus];
  const OverallIcon = overall.icon;

  async function runChecks() {
    setRefreshing(true);
    const nextChecks = await Promise.all(CHECKS.map(async (check) => {
      const startedAt = performance.now();
      try {
        const response = await fetch(`${check.url}?status_page=1&t=${Date.now()}`, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal: AbortSignal.timeout(8000),
        });
        const contentType = response.headers.get('content-type') || '';
        const payload = contentType.includes('application/json') ? await response.json() : null;
        const latencyMs = Math.round(performance.now() - startedAt);
        const status = classifyResult(response, payload);
        // D-2963: detail is user-visible, so it is translated; raw server
        // error/status strings never render.
        const detail = payload?.checks
          ? Object.entries(payload.checks)
              .map(([name, result]) => `${name}: ${t(result?.ok ? 'statusPage.detailOk' : 'statusPage.detailAttention')}`)
              .join(' · ')
          : t('statusPage.detailHttp', { code: response.status });

        return {
          ...check,
          status,
          latencyMs,
          checkedAt: new Date().toISOString(),
          detail,
        };
      } catch (error) {
        return {
          ...check,
          status: 'outage',
          latencyMs: Math.round(performance.now() - startedAt),
          checkedAt: new Date().toISOString(),
          detail: t('statusPage.couldNotReach'),
        };
      }
    }));

    setChecks(nextChecks);
    if (nextChecks.some((c) => c.status === 'operational')) setLastUpdated(new Date().toISOString());
    setRefreshing(false);
  }

  useEffect(() => {
    runChecks();
    const interval = window.setInterval(runChecks, 60_000);
    const tick = window.setInterval(() => setNowTick(Date.now()), 15_000);
    return () => { window.clearInterval(interval); window.clearInterval(tick); };
  }, []);

  return (
    <PageShell hideNav hideFooter>
      <PageMeta
        title={t('statusPage.metaTitle')}
        description={t('statusPage.metaDescription')}
        url="https://status.oxsteed.com/"
        noIndex
      />

      <div style={{
        minHeight: '100vh',
        background:
          'radial-gradient(circle at top left, rgba(249,115,22,.18), transparent 34rem), radial-gradient(circle at bottom right, rgba(37,99,235,.14), transparent 30rem), #08111f',
        color: '#f8fafc',
        padding: '28px clamp(18px, 4vw, 56px)',
      }}>
        <header style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 16,
          maxWidth: 1120,
          margin: '0 auto 44px',
        }}>
          <a href="https://oxsteed.com" style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 12,
            color: '#f8fafc',
            textDecoration: 'none',
            fontWeight: 900,
            fontSize: 24,
            letterSpacing: '-.04em',
          }} data-track="ui.e42bf47766.1">
            <img src="/icons/icon-192.png" alt="OxSteed" width={42} height={42} style={{ borderRadius: 12, display: 'block' }} />
            {t('statusPage.brand')}
          </a>

          <button
            type="button"
            onClick={runChecks}
            disabled={refreshing}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              border: '1px solid rgba(255,255,255,.18)',
              borderRadius: 999,
              background: 'rgba(255,255,255,.08)',
              color: '#f8fafc',
              padding: '10px 14px',
              minHeight: 44,
              fontWeight: 800,
              cursor: refreshing ? 'wait' : 'pointer',
            }} data-track="ui.e42bf47766.2"
          >
            <RefreshCw size={16} style={{ animation: refreshing ? 'ox-status-spin 1s linear infinite' : 'none' }} />
            {t('statusPage.refresh')}
          </button>
        </header>

        <main style={{ maxWidth: 1120, margin: '0 auto' }}>
          <section style={{
            border: '1px solid rgba(255,255,255,.14)',
            borderRadius: 34,
            padding: 'clamp(24px, 5vw, 54px)',
            background: 'linear-gradient(145deg, rgba(15,23,42,.92), rgba(15,23,42,.68))',
            boxShadow: '0 28px 90px rgba(0,0,0,.34)',
            overflow: 'hidden',
            position: 'relative',
          }}>
            <div style={{
              position: 'absolute',
              inset: 'auto -6rem -7rem auto',
              width: 260,
              height: 260,
              borderRadius: '50%',
              background: `${overall.color}22`,
              filter: 'blur(6px)',
            }} />

            <div style={{ position: 'relative', display: 'grid', gap: 24 }}>
              <StatusBadge status={overallStatus} />
              <div style={{ display: 'grid', gap: 16, maxWidth: 760 }}>
                <h1 style={{
                  margin: 0,
                  fontSize: 'clamp(42px, 8vw, 84px)',
                  lineHeight: .92,
                  letterSpacing: '-.075em',
                }}>
                  {t(overall.titleKey)}
                </h1>
                <p style={{
                  margin: 0,
                  color: '#cbd5e1',
                  fontSize: 'clamp(17px, 2vw, 22px)',
                  lineHeight: 1.6,
                }}>
                  {t(overall.messageKey)}
                </p>
              </div>

              <div style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: 12,
                color: '#cbd5e1',
                fontSize: 14,
              }}>
                <span style={metricPillStyle}>
                  <Clock3 size={16} />
                  {t('statusPage.lastUpdated')} {formatTimestamp(lastUpdated, t('statusPage.notCheckedYet'), i18n.resolvedLanguage || i18n.language)}
                </span>
                <span style={metricPillStyle}>
                  <Activity size={16} />
                  {t('statusPage.autoRefresh')}
                </span>
                <span style={metricPillStyle}>
                  <ShieldCheck size={16} />
                  {t('statusPage.checksCount', { count: CHECKS.length })}
                </span>
              </div>
            </div>
          </section>

          <section style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
            gap: 16,
            marginTop: 18,
          }}>
            {checks.map((check) => {
              const statusMeta = STATUS_META[check.status] || STATUS_META.checking;
              const Icon = statusMeta.icon;
              return (
                <article key={check.key} style={{
                  border: '1px solid rgba(255,255,255,.13)',
                  borderRadius: 26,
                  background: 'rgba(15,23,42,.72)',
                  padding: 22,
                  boxShadow: '0 18px 50px rgba(0,0,0,.24)',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                    <span style={{
                      display: 'grid',
                      placeItems: 'center',
                      width: 48,
                      height: 48,
                      borderRadius: 16,
                      background: `${statusMeta.color}16`,
                      color: statusMeta.color,
                    }}>
                      <Icon size={24} />
                    </span>
                    <StatusBadge status={check.status} />
                  </div>

                  <h2 style={{ margin: '18px 0 8px', fontSize: 22, letterSpacing: '-.04em' }}>
                    {t(check.labelKey)}
                  </h2>
                  <p style={{ margin: 0, color: '#94a3b8', lineHeight: 1.55 }}>
                    {t(check.descKey)}
                  </p>

                  <dl style={{
                    display: 'grid',
                    gap: 10,
                    margin: '18px 0 0',
                    paddingTop: 16,
                    borderTop: '1px solid rgba(255,255,255,.1)',
                    color: '#cbd5e1',
                    fontSize: 14,
                  }}>
                    <div style={detailRowStyle}>
                      <dt>{t('statusPage.endpoint')}</dt>
                      <dd>{check.url}</dd>
                    </div>
                    <div style={detailRowStyle}>
                      <dt>{t('statusPage.latency')}</dt>
                      <dd>{check.latencyMs === null ? t('statusPage.stateChecking') : `${check.latencyMs} ms`}</dd>
                    </div>
                    <div style={detailRowStyle}>
                      <dt>{t('statusPage.detail')}</dt>
                      <dd>{check.detail || t('statusPage.waitingFirstCheck')}</dd>
                    </div>
                  </dl>
                </article>
              );
            })}
          </section>

          <footer style={{
            display: 'flex',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 12,
            marginTop: 28,
            color: '#94a3b8',
            fontSize: 14,
          }}>
            <span>{t('statusPage.needHelp')} <a href="mailto:support@oxsteed.com" style={{ color: '#fb923c' }} data-track="ui.e42bf47766.3">support@oxsteed.com</a></span>
            <span>{t('statusPage.poweredBy')}</span>
          </footer>
        </main>
      </div>

      <style>{`
        @keyframes ox-status-spin {
          to { transform: rotate(360deg); }
        }
        @media (max-width: 620px) {
          #main-content { padding: 0 !important; }
        }
      `}</style>
    </PageShell>
  );
}

const metricPillStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: 8,
  padding: '10px 12px',
  border: '1px solid rgba(255,255,255,.12)',
  borderRadius: 999,
  background: 'rgba(255,255,255,.06)',
};

const detailRowStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(82px, auto) 1fr',
  gap: 12,
};
