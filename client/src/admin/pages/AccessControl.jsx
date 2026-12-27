import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Lock, Search, X, ShieldCheck, Eye, AlertTriangle, Ticket, History, Users, FileText,
} from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import {
  approveSectorChange, cancelSectorChange, fetchAccessSectors, rejectSectorChange, revokeSectorInvite,
} from '../../api/accessControl';
import SectorsTab from '../components/accessControl/SectorsTab';
import SectorDetail from '../components/accessControl/SectorDetail';
import StarterSetTab from '../components/accessControl/StarterSetTab';
import SectorInviteComposer from '../components/accessControl/SectorInviteComposer';
import BulkBar from '../components/accessControl/BulkBar';
import SectionLoadError from '../../components/SectionLoadError';
import BulkConfirmDialog from '../components/accessControl/BulkConfirmDialog';
import { Check as SelectBox } from '../components/accessControl/ui';
import { selectionState, toggleAll, toggleKey } from '../lib/sectorModel';
import {
  approveAccessChange, approveInviteRequest, cancelAccessChange, createFeatureInvites,
  denyInviteRequest, fetchAccessAudit, fetchAccessFeature, fetchAccessFeatures,
  fetchFeatureInvites, fetchFeatureLicenses, fetchIdentitySummary, fetchInviteRequests, markFeatureRequiresLicense, rejectAccessChange,
  createInvestorInvitation, removeFeatureLicense, revokeFeatureGrant, revokeFeatureInvite, revokeInvestorInvitation, saveFeatureLicense,
  setAccessLevel, setLegalHold, proposeLegalHoldClear, approveLegalHoldClear, rejectLegalHoldClear, cancelLegalHoldClear,
} from '../../api/accessControl';
import {
  LEVELS, filterFeatures, formatDate, groupBySector, isOpenLevelLocked, isGraduationBlockedByLegalHold, levelDiffers,
  parseEmails, previewHref, summaryTiles, validReason,
} from '../lib/accessControlModel';

const K = 'accessControl.admin';
const panel = 'rounded-xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-[#111318]';
const input = 'w-full rounded-lg border border-gray-300 bg-gray-100 px-3 py-2 text-sm text-gray-900 placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white';
const btn = 'rounded-lg border border-orange-600/60 px-2.5 py-1.5 text-xs font-semibold text-orange-800 hover:bg-orange-500/10 disabled:cursor-not-allowed disabled:opacity-85 dark:border-orange-500/60 dark:text-orange-200';
const btnSolid = 'rounded-lg border border-orange-700 bg-solid-orange px-3 py-1.5 text-xs font-semibold text-on-solid hover:bg-solid-orange-hover disabled:cursor-not-allowed disabled:opacity-85';
const btnDanger = 'rounded-lg border border-red-600/50 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-85 dark:text-red-300';
const muted = 'text-fg-gray dark:text-gray-400';

const LEVEL_STYLE = {
  public: 'bg-solid-green text-on-solid',
  pro: 'bg-solid-violet text-on-solid',
  invite_only: 'bg-solid-orange text-on-solid',
  off: 'bg-surf-gray-700 text-fg-white dark:bg-gray-600',
};
const LEVEL_CHIP = {
  public: 'bg-green-500/10 text-green-800 dark:text-green-300',
  pro: 'bg-violet-500/10 text-violet-800 dark:text-violet-300',
  invite_only: 'bg-orange-500/10 text-orange-800 dark:text-orange-300',
  off: 'bg-gray-500/15 text-gray-700 dark:text-gray-300',
};
const TABS = ['sectors', 'features', 'starter', 'invites', 'requests', 'audit', 'licenses'];
const SECTOR_TABS = new Set(['sectors', 'starter', 'invites']);

function errorText(t, err) {
  const code = err?.response?.data?.code;
  return code ? t(`${K}.errors.${code}`, { defaultValue: err?.response?.data?.error || t(`${K}.errors.generic`) }) : t(`${K}.errors.generic`);
}

export default function AccessControl() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState('sectors');
  const [sectorData, setSectorData] = useState(null);
  const [sectorView, setSectorView] = useState(null);
  const [bulkDialog, setBulkDialog] = useState(null);
  const [invitePreselect, setInvitePreselect] = useState([]);
  const [featureSel, setFeatureSel] = useState(() => new Set());
  const [refreshToken, setRefreshToken] = useState(0);
  const [query, setQuery] = useState('');
  const [levelFilter, setLevelFilter] = useState('all');
  const [selected, setSelected] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [toast, setToast] = useState(null);
  const [previewAudience, setPreviewAudience] = useState('guest');

  const name = useCallback((key) => t(`accessControl.features.${key}`, { defaultValue: key }), [t]);
  const sectorName = useCallback((key) => t(`accessControl.sectors.${key}`, { defaultValue: key }), [t]);
  const sectorSub = useCallback((key) => t(`accessControl.sectorSub.${key}`, { defaultValue: '' }), [t]);

  const load = useCallback(async () => {
    try {
      const [features, sectors] = await Promise.all([fetchAccessFeatures(), fetchAccessSectors()]);
      setData(features);
      setSectorData(sectors);
      setError(null);
    } catch (err) {
      setError(errorText(t, err));
    }
    setRefreshToken(Date.now());
  }, [t]);
  useEffect(() => { load(); }, [load]);

  const features = data?.features || [];
  const groups = useMemo(
    () => groupBySector(filterFeatures(features, { query, level: levelFilter, label: name })),
    [features, query, levelFilter, name],
  );
  const pending = features.filter((f) => f.pendingChange);
  const pendingSectors = (sectorData?.sectors || []).filter((s) => s.pendingChange);
  const sectorSummary = sectorData?.summary;

  function openBulk(spec) {
    setBulkDialog({ ...spec, keys: [...spec.keys] });
  }

  function bulkDone(result) {
    const sum = result?.summary || {};
    setToast({
      tone: 'ok',
      text: t(`${K}.bulk.done`, { applied: sum.apply || 0, pending: sum.pending_second_approval || 0, held: (sum.held_back || 0) }),
    });
    bulkDialog?.onApplied?.();
    load();
  }

  function inviteSectors(keys) {
    setInvitePreselect(keys);
    setSectorView(null);
    setTab('invites');
  }

  // Slice 3: okKey may be a function of the result, so the toast can
  // reflect the two-stage outcome (first approval vs activation vs
  // identity-blocked) instead of one fixed string.
  async function run(action, okKey) {
    try {
      const result = await action();
      const key = typeof okKey === 'function' ? okKey(result) : okKey;
      setToast({ tone: 'ok', text: t(key, { defaultValue: t(`${K}.saved`) }) });
      await load();
      if (selected) setSelected({ ...selected, refresh: Date.now() });
      return result;
    } catch (err) {
      setToast({ tone: 'error', text: errorText(t, err) });
      return null;
    }
  }

  function askLevel(feature, level) {
    // Slice 4 (D-1254): every tier change needs a second admin, so the
    // confirm always explains the two-admin step and always files a
    // request; nothing applies immediately any more.
    if (feature.level === level || isOpenLevelLocked(feature, level) || isGraduationBlockedByLegalHold(feature, level) || feature.pendingChange) return;
    setConfirm({
      title: t(`${K}.confirm.levelTitle`, { name: name(feature.key) }),
      body: t(`${K}.confirm.levelBody`, { from: t(`accessControl.level.${feature.level}`), to: t(`accessControl.level.${level}`) }),
      note: t(`${K}.confirm.secondAdminNote`),
      cta: t(`${K}.confirm.requestCta`),
      onConfirm: (reason) => run(
        () => setAccessLevel(feature.key, level, reason),
        `${K}.toast.requested`,
      ),
    });
  }

  return (
    <div className="space-y-5 p-4 sm:p-6" data-testid="access-control-page">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-orange-800 dark:text-orange-300">{t(`${K}.kicker`)}</p>
          <h1 className="mt-1 text-[28px] font-bold tracking-tight text-gray-900 dark:text-white">{t(`${K}.title`)}</h1>
          <p className={`mt-1 max-w-2xl text-sm ${muted}`}>{SECTOR_TABS.has(tab) ? t(`${K}.subtitleSectors`) : t(`${K}.subtitle`)}</p>
        </div>
        <div className={`${panel} flex flex-wrap items-center gap-2 p-2`}>
          <Eye className="h-4 w-4 text-orange-600 dark:text-orange-400" aria-hidden="true" />
          <label htmlFor="ac-preview" className="text-xs font-semibold text-gray-700 dark:text-gray-300">{t(`${K}.previewAs`)}</label>
          <select id="ac-preview" value={previewAudience} onChange={(e) => setPreviewAudience(e.target.value)} className="rounded-lg border border-gray-300 bg-gray-100 px-2 py-1 text-xs text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white">
            {['guest', 'free', 'pro', 'invited'].map((a) => <option key={a} value={a}>{t(`accessControl.audience.${a}`)}</option>)}
          </select>
          <a href={`/?previewAs=${previewAudience}`} target="_blank" rel="noopener" className={btnSolid}>{t(`${K}.previewOpen`)}</a>
        </div>
      </header>

      {pending.map((f) => (
        <div key={f.key} role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-line-yellow-500/85 bg-yellow-500/10 p-3 text-sm text-yellow-900 dark:text-yellow-200" data-testid="pending-banner">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">
            {t(`${K}.pending.banner`, {
              name: name(f.key),
              from: t(`accessControl.level.${f.pendingChange.fromLevel}`),
              to: t(`accessControl.level.${f.pendingChange.toLevel}`),
              admin: f.pendingChange.requestedByName || t(`${K}.pending.anotherAdmin`),
            })}
            {' · '}
            {t(`${K}.pending.approvals`, { count: f.pendingChange.approvals || 1, total: 2 })}
            <span className="ms-1 opacity-80">“{f.pendingChange.reason}”</span>
          </span>
          {String(f.pendingChange.requestedBy) === String(user?.id) ? (
            <>
              <span className="text-xs">{t(`${K}.pending.waiting`)}</span>
              <button type="button" className={btn} onClick={() => run(() => cancelAccessChange(f.pendingChange.id), `${K}.toast.cancelled`)}>{t(`${K}.pending.cancel`)}</button>
            </>
          ) : (
            <>
              <button type="button" className={btnSolid} onClick={() => run(() => approveAccessChange(f.pendingChange.id), `${K}.toast.approved`)}>{t(`${K}.pending.approve`)}</button>
              <button type="button" className={btnDanger} onClick={() => run(() => rejectAccessChange(f.pendingChange.id), `${K}.toast.rejected`)}>{t(`${K}.pending.reject`)}</button>
            </>
          )}
        </div>
      ))}

      {pendingSectors.map((s) => (
        <div key={s.key} role="status" className="flex flex-wrap items-center gap-3 rounded-xl border border-line-yellow-500/85 bg-yellow-500/10 p-3 text-sm text-yellow-900 dark:text-yellow-200" data-testid="pending-sector-banner">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1">
            {t(`${K}.pending.sectorBanner`, {
              name: sectorName(s.key),
              from: t(`accessControl.level.${s.pendingChange.fromLevel}`),
              to: t(`accessControl.level.${s.pendingChange.toLevel}`),
              admin: s.pendingChange.requestedByName || t(`${K}.pending.anotherAdmin`),
            })}
            <span className="ms-1 opacity-80">“{s.pendingChange.reason}”</span>
          </span>
          {String(s.pendingChange.requestedBy) === String(user?.id) ? (
            <>
              <span className="text-xs">{t(`${K}.pending.waiting`)}</span>
              <button type="button" className={btn} onClick={() => run(() => cancelSectorChange(s.pendingChange.id), `${K}.toast.cancelled`)}>{t(`${K}.pending.cancel`)}</button>
            </>
          ) : (
            <>
              <button type="button" className={btnSolid} onClick={() => run(() => approveSectorChange(s.pendingChange.id), `${K}.toast.approved`)}>{t(`${K}.pending.approve`)}</button>
              <button type="button" className={btnDanger} onClick={() => run(() => rejectSectorChange(s.pendingChange.id), `${K}.toast.rejected`)}>{t(`${K}.pending.reject`)}</button>
            </>
          )}
        </div>
      ))}

      {error ? <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-300">{error}</p> : null}

      {SECTOR_TABS.has(tab) ? (
        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label={t(`${K}.tilesLabel`)} data-testid="sector-tiles">
          {['public', 'pro', 'invite_only', 'off'].map((level) => (
            <div key={level} className={`${panel} p-4`}>
              <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${LEVEL_CHIP[level]}`}>{t(`${K}.sectorTiles.label.${level}`)}</span>
              <span className="mt-2 block text-3xl font-bold text-gray-900 dark:text-white">{level === 'off' ? (sectorSummary?.off || 0) + (sectorSummary?.staff || 0) : (sectorSummary?.[level] || 0)}</span>
              <span className={`text-xs ${muted}`}>
                {t(`${K}.sectorTiles.hint.${level}`, {
                  total: sectorSummary?.total || 0,
                  starter: sectorData?.starter?.sectorKeys?.length || 0,
                  staff: sectorSummary?.staff || 0,
                  invited: (sectorData?.sectors || []).filter((x) => x.level === 'invite_only').reduce((n, x) => n + (x.counts?.grants || 0), 0),
                })}
              </span>
            </div>
          ))}
        </section>
      ) : (
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label={t(`${K}.tilesLabel`)}>
        {summaryTiles(data?.summary).map((tile) => (
          <button
            key={tile.key}
            type="button"
            onClick={() => { setTab('features'); setLevelFilter(levelFilter === tile.key ? 'all' : tile.key); }}
            className={`${panel} p-4 text-start transition hover:border-line-orange-500/85 ${levelFilter === tile.key ? 'ring-2 ring-line-orange-500/85' : ''}`}
          >
            <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${LEVEL_CHIP[tile.key]}`}>{t(`accessControl.level.${tile.key}`)}</span>
            <span className="mt-2 block text-3xl font-bold text-gray-900 dark:text-white">{tile.value}</span>
            <span className={`text-xs ${muted}`}>{t(`${K}.tileOf`, { total: data?.summary?.total || 0 })}</span>
          </button>
        ))}
        <div className={`${panel} p-4`}>
          <span className="inline-flex items-center gap-1 rounded-full bg-yellow-500/15 px-2 py-0.5 text-[11px] font-semibold text-yellow-800 dark:text-yellow-300">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />{t(`${K}.licenseTile`)}
          </span>
          <span className="mt-2 block text-3xl font-bold text-gray-900 dark:text-white">{data?.summary?.licenseAttention || 0}</span>
          <span className={`text-xs ${muted}`}>{t(`${K}.licenseTileHint`)}</span>
        </div>
      </section>
      )}

      <nav className="flex flex-wrap gap-1 border-b border-gray-200 dark:border-gray-800" role="tablist">
        {TABS.map((key) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            onClick={() => { setTab(key); setSectorView(null); }}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-semibold ${tab === key ? 'border-orange-600 text-orange-700 dark:text-orange-300' : `border-transparent ${muted} hover:text-gray-900 dark:hover:text-white`}`}
          >
            {t(`${K}.tabs.${key}`)}
            {key === 'sectors' && sectorSummary ? ` (${sectorSummary.total})` : ''}
            {key === 'features' && data?.summary ? ` (${data.summary.total})` : ''}
          </button>
        ))}
      </nav>

      {tab === 'sectors' && !sectorView ? (
        <SectorsTab t={t} data={sectorData} sectorName={sectorName} sectorSub={sectorSub} onOpen={setSectorView} onBulk={openBulk} onInvite={inviteSectors} />
      ) : null}
      {tab === 'sectors' && sectorView ? (
        <SectorDetail
          t={t}
          sectorKey={sectorView}
          refreshToken={refreshToken}
          starterKeys={sectorData?.starter?.sectorKeys || []}
          language={i18n.language}
          sectorName={sectorName}
          sectorSub={sectorSub}
          featureName={name}
          onBack={() => setSectorView(null)}
          onBulk={openBulk}
          onInvite={inviteSectors}
        />
      ) : null}
      {tab === 'starter' ? (
        <StarterSetTab t={t} data={sectorData} sectorName={sectorName} sectorSub={sectorSub} onSaved={() => { setToast({ tone: 'ok', text: t(`${K}.starter.saved`) }); load(); }} />
      ) : null}
      {tab === 'features' ? (
        <section className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-[16rem] flex-1">
              <Search className="pointer-events-none absolute start-3 top-2.5 h-4 w-4 text-fg-gray-muted" aria-hidden="true" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t(`${K}.search`)} aria-label={t(`${K}.search`)} className={`${input} ps-9`} />
            </div>
            <select value={levelFilter} onChange={(e) => setLevelFilter(e.target.value)} aria-label={t(`${K}.filterLevel`)} className={`${input} w-auto`}>
              <option value="all">{t(`${K}.allLevels`)}</option>
              {LEVELS.map((l) => <option key={l} value={l}>{t(`accessControl.level.${l}`)}</option>)}
            </select>
          </div>
          {!data && !error ? <p className={`text-sm ${muted}`}>{t(`${K}.loading`)}</p> : null}
          {data && !groups.length ? <p className={`text-sm ${muted}`}>{t(`${K}.empty`)}</p> : null}
          {groups.map((group) => {
            const groupKeys = group.items.map((f) => f.key);
            return (
              <div key={group.sector} className={`${panel} overflow-hidden`}>
                <h2 className="flex items-center gap-3 border-b border-gray-200 bg-gray-50 px-4 py-2 text-xs font-bold uppercase tracking-wide text-fg-gray dark:border-gray-800 dark:bg-white/[0.03] dark:text-gray-400">
                  <SelectBox state={selectionState(featureSel, groupKeys)} onChange={() => setFeatureSel(toggleAll(featureSel, groupKeys))} label={t(`${K}.sectors.selectGroup`, { group: t(`accessControl.sector.${group.sector}`) })} />
                  {t(`accessControl.sector.${group.sector}`)} · {group.items.length}
                </h2>
                <ul className="divide-y divide-gray-200 dark:divide-gray-800">
                  {group.items.map((f) => (
                    <FeatureRow
                      key={f.key}
                      feature={f}
                      name={name(f.key)}
                      t={t}
                      selected={featureSel.has(f.key)}
                      onSelect={() => setFeatureSel(toggleKey(featureSel, f.key))}
                      onLevel={(l) => askLevel(f, l)}
                      onOpen={() => setSelected({ key: f.key })}
                    />
                  ))}
                </ul>
              </div>
            );
          })}
          <BulkBar
            t={t}
            count={featureSel.size}
            hint={t(`${K}.bulk.featureHint`)}
            onSet={(level) => {
              const levels = new Set(features.filter((f) => featureSel.has(f.key)).map((f) => f.level));
              openBulk({ kind: 'feature', keys: [...featureSel], level, fromLevel: levels.size === 1 ? [...levels][0] : null, onApplied: () => setFeatureSel(new Set()) });
            }}
            onClear={() => setFeatureSel(new Set())}
            testId="feature-bulk-bar"
          />
        </section>
      ) : null}
      {tab === 'invites' ? (
        <div className="space-y-5">
          <SectorInviteComposer
            t={t}
            data={sectorData}
            preselected={invitePreselect}
            language={i18n.language}
            sectorName={sectorName}
            featureName={name}
            refreshToken={refreshToken}
            onSent={() => { setToast({ tone: 'ok', text: t(`${K}.sectorInvite.sent`) }); load(); }}
            onRevoke={(invite) => setConfirm({
              title: t(`${K}.invites.revokeTitle`),
              body: invite.status === 'redeemed' ? t(`${K}.invites.revokeRedeemed`) : null,
              cta: t(`${K}.invites.revoke`),
              danger: true,
              onConfirm: (reason) => run(() => revokeSectorInvite(invite.id, reason), `${K}.toast.inviteRevoked`),
            })}
          />
          <h3 className="pt-2 text-base font-bold text-gray-900 dark:text-white">{t(`${K}.sectorInvite.featureInvites`)}</h3>
          <InvitesTab t={t} name={name} language={i18n.language} run={run} setConfirm={setConfirm} />
        </div>
      ) : null}
      {tab === 'requests' ? <RequestsTab t={t} name={name} language={i18n.language} run={run} currentAdminId={user?.id} /> : null}
      {tab === 'audit' ? <AuditTab t={t} name={name} language={i18n.language} /> : null}
      {tab === 'licenses' ? <LicensesTab t={t} name={name} language={i18n.language} onOpen={(key) => setSelected({ key })} /> : null}

      {selected ? (
        <FeaturePanel
          key={selected.key}
          featureKey={selected.key}
          refreshToken={selected.refresh}
          t={t}
          name={name}
          language={i18n.language}
          previewAudience={previewAudience}
          onClose={() => setSelected(null)}
          run={run}
          setConfirm={setConfirm}
          currentAdminId={user?.id}
          onLevel={(f, l) => askLevel(f, l)}
        />
      ) : null}
      {confirm ? <ConfirmDialog t={t} {...confirm} onClose={() => setConfirm(null)} /> : null}
      {bulkDialog ? (
        <BulkConfirmDialog
          t={t}
          kind={bulkDialog.kind}
          keys={bulkDialog.keys}
          level={bulkDialog.level}
          fromLevel={bulkDialog.fromLevel}
          name={bulkDialog.kind === 'sector' ? sectorName : name}
          onDone={bulkDone}
          onClose={() => setBulkDialog(null)}
        />
      ) : null}
      {toast ? (
        <div role="status" className={`fixed bottom-4 end-4 z-[70] max-w-sm rounded-lg px-4 py-3 text-sm shadow-lg ${toast.tone === 'ok' ? 'bg-surf-gray-900 text-fg-white dark:bg-white dark:text-gray-900' : 'bg-solid-red text-on-solid'}`}>
          <div className="flex items-start gap-3">
            <span className="flex-1">{toast.text}</span>
            <button type="button" onClick={() => setToast(null)} aria-label={t(`${K}.close`)}><X className="h-4 w-4" /></button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function LevelSwitch({ feature, t, onLevel, compact = false }) {
  return (
    <div className="inline-flex overflow-hidden rounded-lg border border-gray-300 dark:border-gray-700" role="radiogroup" aria-label={t(`${K}.levelLabel`)}>
      {LEVELS.map((level) => {
        const locked = isOpenLevelLocked(feature, level);
        const holdLocked = isGraduationBlockedByLegalHold(feature, level);
        const active = feature.level === level;
        return (
          <button
            key={level}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={locked || holdLocked || Boolean(feature.pendingChange)}
            title={holdLocked ? t(`${K}.legalHold.lockedTooltip`) : (locked ? t(`${K}.lockedTooltip`) : undefined)}
            onClick={() => onLevel(level)}
            className={`flex items-center gap-1 border-e border-gray-300 px-2.5 py-1.5 text-xs font-semibold last:border-e-0 dark:border-gray-700 ${active ? LEVEL_STYLE[level] : 'bg-white text-gray-700 hover:bg-gray-100 dark:bg-transparent dark:text-gray-300 dark:hover:bg-white/5'} ${locked || holdLocked ? 'cursor-not-allowed opacity-50' : ''}`}
          >
            {locked || holdLocked ? <Lock className="h-3 w-3" aria-hidden="true" /> : null}
            {compact ? t(`accessControl.levelShort.${level}`) : t(`accessControl.level.${level}`)}
          </button>
        );
      })}
    </div>
  );
}

function LicenseChip({ feature, t }) {
  if (!feature.requiresLicense) return null;
  const status = feature.license?.status || 'missing';
  const style = status === 'valid' ? 'bg-green-500/10 text-green-800 dark:text-green-300'
    : status === 'expiring_soon' ? 'bg-yellow-500/15 text-yellow-800 dark:text-yellow-300'
      : 'bg-red-500/10 text-red-700 dark:text-red-300';
  return <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${style}`}>{status==='unavailable'?t('common.unavailable'):t(`${K}.license.${status}`)}</span>;
}

function FeatureRow({ feature, name, t, onLevel, onOpen, selected = false, onSelect }) {
  return (
    <li className={`flex flex-wrap items-center gap-3 px-4 py-3 ${selected ? 'bg-orange-50 dark:bg-orange-500/10' : ''}`}>
      {onSelect ? <SelectBox state={selected} onChange={onSelect} label={name} /> : null}
      <button type="button" onClick={onOpen} className="min-w-[12rem] flex-1 text-start">
        <span className="block text-sm font-semibold text-gray-900 hover:text-orange-700 dark:text-white dark:hover:text-orange-300">{name}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-fg-gray-muted">
          <code dir="ltr">{feature.key}</code>
          <LicenseChip feature={feature} t={t} />
          {feature.legalHold?.held ? <span className="rounded-full bg-orange-500/15 px-2 py-0.5 font-semibold text-orange-800 dark:text-orange-300">{t(`${K}.legalHold.chip`)}</span> : null}
          {feature.killSwitch?.active ? <span className="rounded-full bg-gray-500/15 px-2 py-0.5 font-semibold text-gray-700 dark:text-gray-300">{t(`${K}.killSwitch`, { env: feature.killSwitch.env })}</span> : null}
          {levelDiffers(feature) && !feature.killSwitch?.active ? (
            <span className={`rounded-full px-2 py-0.5 font-semibold ${LEVEL_CHIP[feature.effectiveLevel]}`}>{t(`${K}.effective`, { level: t(`accessControl.level.${feature.effectiveLevel}`) })}</span>
          ) : null}
          {feature.counts.grants ? <span>{t(`${K}.counts.grants`, { count: feature.counts.grants })}</span> : null}
          {feature.counts.pendingRequests ? <span className="font-semibold text-orange-700 dark:text-orange-300">{t(`${K}.counts.requests`, { count: feature.counts.pendingRequests })}</span> : null}
        </span>
      </button>
      <LevelSwitch feature={feature} t={t} onLevel={onLevel} />
    </li>
  );
}

function ConfirmDialog({ t, title, body, note, cta, onConfirm, onClose, danger = false }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="ac-confirm-title">
      <div className={`${panel} w-full max-w-md p-5 shadow-xl`}>
        <h2 id="ac-confirm-title" className="text-lg font-bold text-gray-900 dark:text-white">{title}</h2>
        {body ? <p className={`mt-2 text-sm ${muted}`}>{body}</p> : null}
        {note ? <p className="mt-3 rounded-lg bg-yellow-500/10 p-3 text-xs text-yellow-900 dark:text-yellow-200">{note}</p> : null}
        <label htmlFor="ac-reason" className="mt-4 block text-xs font-semibold text-gray-700 dark:text-gray-300">{t(`${K}.confirm.reason`)}</label>
        <textarea id="ac-reason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className={`mt-1 ${input}`} placeholder={t(`${K}.confirm.reasonPlaceholder`)} />
        <p className="mt-1 text-[11px] text-fg-gray-muted">{t(`${K}.confirm.reasonHint`)}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className={btn} onClick={onClose}>{t(`${K}.confirm.cancel`)}</button>
          <button
            type="button"
            className={danger ? btnDanger : btnSolid}
            disabled={!validReason(reason) || busy}
            onClick={async () => { setBusy(true); await onConfirm(reason.trim()); setBusy(false); onClose(); }}
          >
            {cta}
          </button>
        </div>
      </div>
    </div>
  );
}

function FeaturePanel({ featureKey, refreshToken, t, name, language, previewAudience, onClose, run, setConfirm, currentAdminId, onLevel }) {
  const [detail, setDetail] = useState(null);
  const [license, setLicense] = useState({ type: '', number: '', region: '', expiresAt: '', documentRef: '', notes: '' });
  const [emails, setEmails] = useState('');
  const [days, setDays] = useState(14);
  const [codes, setCodes] = useState(null);
  const [investorEmail, setInvestorEmail] = useState('');
  const [investorLanguage, setInvestorLanguage] = useState(() => (['en', 'es', 'fr', 'ht', 'ar'].includes(String(language || '').split('-')[0]) ? String(language).split('-')[0] : 'en'));
  const [investorDays, setInvestorDays] = useState(7);
  const [investorSentTo, setInvestorSentTo] = useState('');

  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    const d = await fetchAccessFeature(featureKey).catch(() => null);
    setLoadError(!d);
    setDetail(d);
    const l = d?.feature?.license;
    if (l && l.number) {
      setLicense({ type: l.type || '', number: l.number || '', region: l.region || '', expiresAt: l.expiresAt ? String(l.expiresAt).slice(0, 10) : '', documentRef: l.documentRef || '', notes: l.notes || '' });
    }
  }, [featureKey]);
  useEffect(() => { load(); }, [load, refreshToken]);

  const f = detail?.feature;
  const section = 'border-t border-gray-200 pt-4 dark:border-gray-800';
  return (
    <div className="fixed inset-0 z-[75] flex justify-end bg-black/30" onClick={onClose} role="presentation">
      <aside
        className="h-full w-full max-w-lg overflow-y-auto border-s border-gray-200 bg-white p-5 shadow-2xl dark:border-gray-800 dark:bg-[#0c0e12]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={name(featureKey)}
        data-testid="feature-panel"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">{name(featureKey)}</h2>
            <p className="text-xs text-fg-gray-muted"><code dir="ltr">{featureKey}</code> · {f ? t(`accessControl.sector.${f.sector}`) : ''}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t(`${K}.close`)} className="rounded p-1 text-fg-gray-muted hover:bg-gray-100 dark:hover:bg-white/5"><X className="h-5 w-5" /></button>
        </div>
        {!f && loadError ? <div className="mt-6"><SectionLoadError onRetry={load} /></div> : !f ? <p className={`mt-6 text-sm ${muted}`}>{t(`${K}.loading`)}</p> : (
          <div className="mt-4 space-y-5">
            <div className="space-y-2">
              <LevelSwitch feature={f} t={t} onLevel={(l) => onLevel(f, l)} compact />
              <p className={`text-xs ${muted}`}>
                {t(`${K}.effective`, { level: t(`accessControl.level.${f.effectiveLevel}`) })}
                {f.killSwitch ? ` · ${t(f.killSwitch.active ? `${K}.killSwitch` : `${K}.killSwitchReady`, { env: f.killSwitch.env })}` : ''}
              </p>
              {f.scope === 'platform' ? <p className={`text-xs ${muted}`}>{t(`${K}.platformScope`)}</p> : null}
              <a className={`${btn} inline-flex items-center gap-1`} href={previewHref(f, previewAudience)} target="_blank" rel="noopener">
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />{t(`${K}.previewFeature`, { audience: t(`accessControl.audience.${previewAudience}`) })}
              </a>
            </div>

            {/* Slice 4 (D-1232/D-1258): legal-clearance hold. Set is one
                admin; clearing needs a second, distinct admin. */}
            <div className={section}>
              <h3 className="flex items-center gap-2 text-sm font-bold text-gray-900 dark:text-white">
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />{t(`${K}.legalHold.title`)}
                {f.legalHold?.held ? <span className="rounded-full bg-orange-500/15 px-2 py-0.5 text-[11px] font-semibold text-orange-800 dark:text-orange-300">{t(`${K}.legalHold.chip`)}</span> : null}
              </h3>
              {f.legalHold?.held ? (
                <>
                  <p className={`mt-1 text-xs ${muted}`}>{t(`${K}.legalHold.held`, { reason: f.legalHold.reason || '' })}</p>
                  {f.pendingLegalHoldClear ? (
                    <div className="mt-2 rounded-lg bg-yellow-500/10 p-3 text-xs text-yellow-900 dark:text-yellow-200">
                      <p className="font-semibold">{t(`${K}.legalHold.pendingClear`, { count: 1, total: 2 })}</p>
                      <p className="mt-1 opacity-80">“{f.pendingLegalHoldClear.reason}”</p>
                      <div className="mt-2 flex gap-2">
                        {String(f.pendingLegalHoldClear.requestedBy) === String(currentAdminId) ? (
                          <button type="button" className={btn} onClick={() => run(() => cancelLegalHoldClear(f.pendingLegalHoldClear.id), `${K}.toast.cancelled`).then(load)}>{t(`${K}.legalHold.cancel`)}</button>
                        ) : (
                          <>
                            <button type="button" className={btnSolid} onClick={() => run(() => approveLegalHoldClear(f.pendingLegalHoldClear.id), `${K}.toast.legalHoldCleared`).then(load)}>{t(`${K}.legalHold.approve`)}</button>
                            <button type="button" className={btnDanger} onClick={() => setConfirm({
                              title: t(`${K}.legalHold.clearTitle`),
                              cta: t(`${K}.legalHold.reject`),
                              danger: true,
                              onConfirm: (reason) => run(() => rejectLegalHoldClear(f.pendingLegalHoldClear.id, reason), `${K}.toast.rejected`).then(load),
                            })}>{t(`${K}.legalHold.reject`)}</button>
                          </>
                        )}
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className={`${btn} mt-2`}
                      onClick={() => setConfirm({
                        title: t(`${K}.legalHold.clearTitle`, { name: name(featureKey) }),
                        body: t(`${K}.legalHold.clearBody`),
                        cta: t(`${K}.legalHold.requestClear`),
                        onConfirm: (reason) => run(() => proposeLegalHoldClear(featureKey, reason), `${K}.toast.legalHoldClearRequested`).then(load),
                      })}
                    >
                      {t(`${K}.legalHold.requestClear`)}
                    </button>
                  )}
                </>
              ) : (
                <>
                  <p className={`mt-1 text-xs ${muted}`}>{t(`${K}.legalHold.setBody`)}</p>
                  {['public', 'pro'].includes(f.level) ? (
                    <p className={`mt-2 text-xs ${muted}`}>{t(`${K}.legalHold.setRequiresInviteOnly`)}</p>
                  ) : (
                    <button
                      type="button"
                      className={`${btn} mt-2`}
                      onClick={() => setConfirm({
                        title: t(`${K}.legalHold.setTitle`, { name: name(featureKey) }),
                        body: t(`${K}.legalHold.setBody`),
                        cta: t(`${K}.legalHold.set`),
                        onConfirm: (reason) => run(() => setLegalHold(featureKey, reason), `${K}.toast.legalHoldSet`).then(load),
                      })}
                    >
                      {t(`${K}.legalHold.set`)}
                    </button>
                  )}
                </>
              )}
            </div>

            <div className={section}>
              <h3 className="flex items-center gap-2 text-sm font-bold text-gray-900 dark:text-white">
                <FileText className="h-4 w-4" aria-hidden="true" />{t(`${K}.license.title`)} <LicenseChip feature={f} t={t} />
              </h3>
              <p className={`mt-1 text-xs ${muted}`}>{f.requiresLicense ? t(`${K}.license.required`) : t(`${K}.license.optional`)}</p>
              {!f.requiresLicense ? (
                <button
                  type="button"
                  className={`${btn} mt-2`}
                  onClick={() => setConfirm({
                    title: t(`${K}.license.markTitle`, { name: name(featureKey) }),
                    body: t(`${K}.license.markBody`),
                    cta: t(`${K}.license.mark`),
                    onConfirm: (reason) => run(() => markFeatureRequiresLicense(featureKey, reason), `${K}.toast.markedLicensed`),
                  })}
                >
                  {t(`${K}.license.mark`)}
                </button>
              ) : null}
              <div className="mt-3 grid grid-cols-2 gap-2">
                {['type', 'number', 'region'].map((field) => (
                  <label key={field} className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                    {t(`${K}.license.${field}`)}
                    <input value={license[field]} onChange={(e) => setLicense({ ...license, [field]: e.target.value })} className={`mt-1 ${input}`} />
                  </label>
                ))}
                <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                  {t(`${K}.license.expiresAt`)}
                  <input type="date" value={license.expiresAt} onChange={(e) => setLicense({ ...license, expiresAt: e.target.value })} className={`mt-1 ${input}`} />
                </label>
                <label className="col-span-2 block text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                  {t(`${K}.license.documentRef`)}
                  <input dir="ltr" value={license.documentRef} onChange={(e) => setLicense({ ...license, documentRef: e.target.value })} placeholder="https://…" className={`mt-1 ${input}`} />
                </label>
                <label className="col-span-2 block text-[11px] font-semibold text-gray-700 dark:text-gray-300">
                  {t(`${K}.license.notes`)}
                  <textarea rows={2} value={license.notes} onChange={(e) => setLicense({ ...license, notes: e.target.value })} className={`mt-1 ${input}`} />
                </label>
              </div>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  className={btnSolid}
                  disabled={!license.type || !license.number || !license.region}
                  onClick={() => setConfirm({
                    title: t(`${K}.license.saveTitle`, { name: name(featureKey) }),
                    cta: t(`${K}.license.save`),
                    onConfirm: (reason) => run(() => saveFeatureLicense(featureKey, { ...license, expiresAt: license.expiresAt || null, reason }), `${K}.toast.licenseSaved`),
                  })}
                >
                  {t(`${K}.license.save`)}
                </button>
                {f.license?.number ? (
                  <button
                    type="button"
                    className={btnDanger}
                    onClick={() => setConfirm({
                      title: t(`${K}.license.removeTitle`, { name: name(featureKey) }),
                      body: t(`${K}.license.removeBody`),
                      cta: t(`${K}.license.remove`),
                      danger: true,
                      onConfirm: (reason) => run(() => removeFeatureLicense(featureKey, reason), `${K}.toast.licenseRemoved`),
                    })}
                  >
                    {t(`${K}.license.remove`)}
                  </button>
                ) : null}
              </div>
            </div>

            {featureKey === 'invest' ? (
              <div className={section}>
                <h3 className="flex items-center gap-2 text-sm font-bold text-gray-900 dark:text-white"><Ticket className="h-4 w-4" aria-hidden="true" />{t(`${K}.investorInvite.title`)}</h3>
                <p className={`mt-1 text-xs ${muted}`}>{t(`${K}.investorInvite.hint`)}</p>
                <label className="mt-3 block text-[11px] font-semibold text-gray-700 dark:text-gray-300" htmlFor="ac-investor-email">
                  {t(`${K}.investorInvite.email`)}
                  <input
                    id="ac-investor-email"
                    type="email"
                    dir="ltr"
                    value={investorEmail}
                    onChange={(e) => setInvestorEmail(e.target.value)}
                    placeholder={t(`${K}.investorInvite.emailPlaceholder`)}
                    className={`mt-1 ${input}`}
                  />
                </label>
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300" htmlFor="ac-investor-language">
                    {t(`${K}.investorInvite.language`)}
                    <select id="ac-investor-language" value={investorLanguage} onChange={(e) => setInvestorLanguage(e.target.value)} className={`mt-1 ${input} w-auto`}>
                      <option value="en">English</option>
                      <option value="es">Español</option>
                      <option value="fr">Français</option>
                      <option value="ht">Kreyòl</option>
                      <option value="ar">العربية</option>
                    </select>
                  </label>
                  <label className="block text-[11px] font-semibold text-gray-700 dark:text-gray-300" htmlFor="ac-investor-days">
                    {t(`${K}.invites.days`)}
                    <input id="ac-investor-days" type="number" min={1} max={90} value={investorDays} onChange={(e) => setInvestorDays(Number(e.target.value))} className={`mt-1 ${input} w-20`} />
                  </label>
                  <button
                    type="button"
                    className={btnSolid}
                    disabled={!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(investorEmail.trim())}
                    onClick={async () => {
                      const email = investorEmail.trim().toLowerCase();
                      const result = await run(() => createInvestorInvitation({
                        email,
                        language: investorLanguage,
                        expiresAt: new Date(Date.now() + Math.max(1, investorDays || 7) * 24 * 60 * 60 * 1000).toISOString(),
                      }), `${K}.investorInvite.sent`);
                      if (result?.invitation) { setInvestorSentTo(email); setInvestorEmail(''); load(); }
                    }}
                  >
                    {t(`${K}.investorInvite.send`)}
                  </button>
                </div>
                {investorSentTo ? (
                  <p className="mt-3 rounded-lg bg-orange-500/10 p-3 text-xs text-orange-900 dark:text-orange-200" role="status">
                    {t(`${K}.investorInvite.sentTo`, { email: investorSentTo })}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className={section}>
              <h3 className="flex items-center gap-2 text-sm font-bold text-gray-900 dark:text-white"><Ticket className="h-4 w-4" aria-hidden="true" />{t(`${K}.invites.title`)}</h3>
              <textarea rows={3} value={emails} onChange={(e) => setEmails(e.target.value)} placeholder={t(`${K}.invites.emailsPlaceholder`)} aria-label={t(`${K}.invites.emails`)} className={`mt-2 ${input}`} dir="ltr" />
              <div className="mt-2 flex items-center gap-2">
                <label className="text-[11px] font-semibold text-gray-700 dark:text-gray-300" htmlFor="ac-days">{t(`${K}.invites.days`)}</label>
                <input id="ac-days" type="number" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value))} className={`${input} w-20`} />
                <button
                  type="button"
                  className={btnSolid}
                  disabled={!parseEmails(emails).length}
                  onClick={async () => {
                    const result = await run(() => createFeatureInvites(featureKey, { emails: parseEmails(emails), expiresInDays: days }), `${K}.toast.invitesSent`);
                    if (result?.invites) { setCodes(result.invites); setEmails(''); load(); }
                  }}
                >
                  {t(`${K}.invites.send`, { count: parseEmails(emails).length })}
                </button>
              </div>
              {codes ? (
                <div className="mt-3 rounded-lg bg-orange-500/10 p-3 text-xs text-orange-900 dark:text-orange-200" role="status">
                  <p className="font-semibold">{t(`${K}.invites.codesOnce`)}</p>
                  <ul className="mt-1 space-y-0.5 font-mono" dir="ltr">{codes.map((c) => <li key={c.id}>{c.email}: {c.code}</li>)}</ul>
                </div>
              ) : null}
              <InviteList invites={detail.invites} t={t} language={language} run={run} setConfirm={setConfirm} reload={load} />
              <p className={`mt-2 text-xs ${muted}`}>{t(`${K}.invites.autoGrant`)}</p>
              {detail.legacyInvites?.length ? (
                <div className="mt-3">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-fg-gray-muted">{t(`${K}.invites.legacy`)}</p>
                  <ul className="mt-1 space-y-1 text-xs">
                    {detail.legacyInvites.slice(0, 20).map((i) => (
                      <li key={i.id} className="flex items-center justify-between gap-2">
                        <span dir="ltr">{i.email}</span>
                        <span className="flex items-center gap-2">
                          <span className={muted}>{t(`${K}.invites.status.${i.status}`, { defaultValue: i.status })}</span>
                          {['sent', 'consumed'].includes(i.status) && i.source === 'investor' ? (
                            <button
                              type="button"
                              className={btnDanger}
                              onClick={() => setConfirm({
                                title: t(`${K}.invites.revokeTitle`),
                                body: i.status === 'consumed' ? t(`${K}.invites.revokeRedeemed`) : null,
                                cta: t(`${K}.invites.revoke`),
                                danger: true,
                                onConfirm: (reason) => run(() => revokeInvestorInvitation(i.id, reason), `${K}.toast.inviteRevoked`).then(load),
                              })}
                            >
                              {t(`${K}.invites.revoke`)}
                            </button>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>

            <div className={section}>
              <h3 className="flex items-center gap-2 text-sm font-bold text-gray-900 dark:text-white"><Users className="h-4 w-4" aria-hidden="true" />{t(`${K}.grants.title`, { count: detail.grants.length })}</h3>
              {detail.requests.length ? (
                <ul className="mt-2 space-y-2">
                  {detail.requests.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-orange-500/5 p-2 text-xs">
                      <InviteRequestRow r={r} t={t} name={name} language={language} run={run} currentAdminId={currentAdminId} onDone={load} />
                    </li>
                  ))}
                </ul>
              ) : null}
              <ul className="mt-2 divide-y divide-gray-200 text-xs dark:divide-gray-800">
                {detail.grants.map((g) => (
                  <li key={g.id} className="flex items-center justify-between gap-2 py-1.5">
                    <span>{g.name || g.email} <span className={muted}>· {t(`${K}.grants.source.${g.source}`)}</span></span>
                    <button
                      type="button"
                      className={btnDanger}
                      onClick={() => setConfirm({
                        title: t(`${K}.grants.removeTitle`, { name: g.name || g.email }),
                        cta: t(`${K}.grants.remove`),
                        danger: true,
                        onConfirm: (reason) => run(() => revokeFeatureGrant(g.id, reason), `${K}.toast.accessRemoved`).then(load),
                      })}
                    >
                      {t(`${K}.grants.remove`)}
                    </button>
                  </li>
                ))}
                {!detail.grants.length ? <li className={`py-1.5 ${muted}`}>{t(`${K}.grants.none`)}</li> : null}
              </ul>
            </div>

            <div className={section}>
              <h3 className="flex items-center gap-2 text-sm font-bold text-gray-900 dark:text-white"><History className="h-4 w-4" aria-hidden="true" />{t(`${K}.history.title`)}</h3>
              <ol className="mt-2 space-y-2 text-xs">
                {detail.history.map((h) => (
                  <li key={h.id} className="rounded-lg border border-gray-200 p-2 dark:border-gray-800">
                    <div className="flex justify-between gap-2">
                      <strong>{t(`accessControl.level.${h.from_level}`)} → {t(`accessControl.level.${h.to_level}`)}</strong>
                      <span className={muted}>{formatDate(h.created_at, language)}</span>
                    </div>
                    <p className={muted}>{h.reason}</p>
                    <p className="text-fg-gray-muted">
                      {t(`${K}.history.status.${h.status}`)} · {h.requested_by_name || '—'}{h.decided_by_name && h.decided_by !== h.requested_by ? ` · ${t(`${K}.history.approvedBy`, { name: h.decided_by_name })}` : ''}
                    </p>
                  </li>
                ))}
                {!detail.history.length ? <li className={muted}>{t(`${K}.history.none`)}</li> : null}
              </ol>
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}

function InviteList({ invites = [], t, language, run, setConfirm, reload, name }) {
  if (!invites.length) return <p className={`mt-3 text-xs ${muted}`}>{t(`${K}.invites.none`)}</p>;
  return (
    <ul className="mt-3 divide-y divide-gray-200 text-xs dark:divide-gray-800">
      {invites.map((i) => (
        <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
          <span className="min-w-0 flex-1 truncate" dir="ltr">{i.email || i.user_id}</span>
          {name ? <span className={muted}>{name(i.feature_key)}</span> : null}
          <span className={muted}>{t(`${K}.invites.status.${i.status}`)} · {formatDate(i.expires_at, language)}</span>
          {['sent', 'redeemed', 'locked'].includes(i.status) ? (
            <button
              type="button"
              className={btnDanger}
              onClick={() => setConfirm({
                title: t(`${K}.invites.revokeTitle`),
                body: i.status === 'redeemed' ? t(`${K}.invites.revokeRedeemed`) : null,
                cta: t(`${K}.invites.revoke`),
                danger: true,
                onConfirm: (reason) => run(() => revokeFeatureInvite(i.id, reason), `${K}.toast.inviteRevoked`).then(() => reload?.()),
              })}
            >
              {t(`${K}.invites.revoke`)}
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function InvitesTab({ t, name, language, run, setConfirm }) {
  const [status, setStatus] = useState('');
  const [invites, setInvites] = useState(null);
  const load = useCallback(() => fetchFeatureInvites(status ? { status } : {}).then((d) => setInvites(d.invites)).catch(() => setInvites([])), [status]);
  useEffect(() => { load(); }, [load]);
  return (
    <section className={`${panel} p-4`}>
      <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label={t(`${K}.invites.filter`)} className={`${input} w-auto`}>
        <option value="">{t(`${K}.invites.all`)}</option>
        {['sent', 'redeemed', 'expired', 'revoked', 'locked'].map((s) => <option key={s} value={s}>{t(`${K}.invites.status.${s}`)}</option>)}
      </select>
      {invites === null ? <p className={`mt-3 text-sm ${muted}`}>{t(`${K}.loading`)}</p>
        : <InviteList invites={invites} t={t} language={language} run={run} setConfirm={setConfirm} reload={load} name={name} />}
    </section>
  );
}

function RequestsTab({ t, name, language, run, currentAdminId }) {
  const [requests, setRequests] = useState(null);
  const load = useCallback(() => fetchInviteRequests({ status: 'pending' }).then((d) => setRequests(d.requests)).catch(() => setRequests([])), []);
  useEffect(() => { load(); }, [load]);
  return (
    <section className={`${panel} divide-y divide-gray-200 dark:divide-gray-800`}>
      {requests === null ? <p className={`p-4 text-sm ${muted}`}>{t(`${K}.loading`)}</p> : null}
      {requests && !requests.length ? <p className={`p-4 text-sm ${muted}`}>{t(`${K}.requests.none`)}</p> : null}
      {(requests || []).map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-3 p-4 text-sm">
          <InviteRequestRow r={r} t={t} name={name} language={language} run={run} currentAdminId={currentAdminId} onDone={load} />
        </div>
      ))}
    </section>
  );
}

// Slice 3: one invite-request row shared by the Requests tab and the
// feature detail panel. Shows the two-admin state (first/second
// approval, "N of 2 approvals"), the user's live invite state, and the
// minimal-visibility Didit summary (verdict + freshness only, never
// document numbers, national IDs, addresses, or images). Approve is
// disabled for an admin who already approved the request and for the
// admin whose own access is requested (the server enforces the same
// distinct-admins rule); the two-admin rule is visible as the count.
const identityCache = new Map();
function useIdentitySummary(userId) {
  const [summary, setSummary] = useState(() => (userId ? identityCache.get(userId) : undefined) || null);
  useEffect(() => {
    if (!userId || identityCache.has(userId)) return;
    let live = true;
    fetchIdentitySummary(userId).then((d) => {
      identityCache.set(userId, d?.didit || null);
      if (live) setSummary(d?.didit || null);
    }).catch(() => { identityCache.set(userId, null); });
    return () => { live = false; };
  }, [userId]);
  return summary;
}

function approvalCount(r) {
  return (r.first_approved_by ? 1 : 0) + (r.second_approved_by ? 1 : 0);
}

function InviteRequestRow({ r, t, name, language, run, currentAdminId, onDone }) {
  const didit = useIdentitySummary(r.user_id);
  const count = approvalCount(r);
  const alreadyApproved = Boolean(currentAdminId
    && (r.first_approved_by === currentAdminId || r.second_approved_by === currentAdminId));
  const ownRequest = Boolean(currentAdminId && r.user_id === currentAdminId);
  const approveDisabled = alreadyApproved || ownRequest;
  const approveTitle = alreadyApproved
    ? t(`${K}.requests.alreadyApproved`)
    : ownRequest ? t(`${K}.requests.ownRequest`) : undefined;
  // The parent run() reloads the feature list, not this queue, so the
  // row reloads its own list after the decision lands.
  const onApprove = () => run(
    () => approveInviteRequest(r.id),
    (res) => (res?.status === 'pending_second_approval'
      ? `${K}.toast.requestFirstApproved`
      : res?.status === 'awaiting_identity' ? `${K}.toast.requestIdentityBlocked` : `${K}.toast.requestApproved`),
  ).then(() => onDone?.());
  const diditText = didit
    ? (didit.status === 'verified' && didit.freshness === 'fresh'
      ? t(`${K}.requests.identityVerified`)
      : didit.status === 'verified'
        ? t(`${K}.requests.identityStale`)
        : t(`${K}.requests.identityMissing`))
      + (didit.nameMatchesAccount === true ? ` · ${t(`${K}.requests.nameMatches`)}`
        : didit.nameMatchesAccount === false ? ` · ${t(`${K}.requests.nameDiffers`)}` : '')
    : null;
  const firstLine = r.first_approved_by
    ? t(`${K}.requests.firstApprovalBy`, { name: r.first_approved_by_name || r.first_approved_by, date: formatDate(r.first_approved_at, language) })
    : t(`${K}.requests.awaitingFirst`);
  const secondLine = r.second_approved_by
    ? t(`${K}.requests.secondApprovalBy`, { name: r.second_approved_by_name || r.second_approved_by, date: formatDate(r.second_approved_at, language) })
    : t(`${K}.requests.awaitingSecond`);
  const blockedText = r.status === 'awaiting_identity'
    ? `${t(`${K}.requests.identityBlocked`)}: ${r.identity_block_reason === 'identity_verification_stale'
      ? t('accessControl.identity.verificationStale') : t('accessControl.identity.verificationRequired')}`
    : null;
  return (
    <>
      <div className="min-w-[12rem] flex-1">
        <p className="font-semibold text-gray-900 dark:text-white">{r.name || r.email}</p>
        <p className={`text-xs ${muted}`}>{name(r.feature_key)} · {formatDate(r.created_at, language)}{r.note ? ` · “${r.note}”` : ''}</p>
        <p className={`mt-1 text-xs ${muted}`}>
          {r.invite_status ? t(`${K}.requests.inviteStatus.${r.invite_status}`, { defaultValue: r.invite_status }) : t(`${K}.requests.noInvite`)}
          {diditText ? ` · ${diditText}` : ''}
        </p>
        <p className="mt-1 text-xs font-semibold text-gray-900 dark:text-white">
          {t(`${K}.requests.approvals`, { count })} · {firstLine} · {secondLine}
        </p>
        {blockedText ? <p className="mt-1 text-xs font-semibold text-orange-700 dark:text-orange-300">{blockedText}</p> : null}
      </div>
      <button type="button" className={btnSolid} disabled={approveDisabled} title={approveTitle} onClick={onApprove}>
        {r.status === 'awaiting_identity' ? t(`${K}.requests.retryActivation`) : t(`${K}.requests.approve`)}
      </button>
      <button type="button" className={btnDanger} onClick={() => run(() => denyInviteRequest(r.id), `${K}.toast.requestDenied`).then(() => onDone?.())}>{t(`${K}.requests.deny`)}</button>
    </>
  );
}

function AuditTab({ t, name, language }) {
  const [entries, setEntries] = useState(null);
  useEffect(() => { fetchAccessAudit().then((d) => setEntries(d.entries)).catch(() => setEntries([])); }, []);
  return (
    <section className={`${panel} overflow-x-auto`}>
      <table className="w-full text-start text-sm">
        <thead className="bg-gray-50 text-xs uppercase tracking-wide text-fg-gray dark:bg-white/[0.03] dark:text-gray-400">
          <tr>
            <th className="px-4 py-2 text-start">{t(`${K}.audit.when`)}</th>
            <th className="px-4 py-2 text-start">{t(`${K}.audit.admin`)}</th>
            <th className="px-4 py-2 text-start">{t(`${K}.audit.feature`)}</th>
            <th className="px-4 py-2 text-start">{t(`${K}.audit.action`)}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
          {(entries || []).map((e) => (
            <tr key={e.id}>
              <td className={`whitespace-nowrap px-4 py-2 text-xs ${muted}`}>{formatDate(e.created_at, language)}</td>
              <td className="px-4 py-2 text-xs text-gray-900 dark:text-white">{e.admin_name || '—'}</td>
              <td className="px-4 py-2 text-xs text-gray-900 dark:text-white">{e.feature_key ? name(e.feature_key) : '—'}</td>
              <td className="px-4 py-2 text-xs">
                <span className="font-semibold text-gray-900 dark:text-white">{t(`${K}.audit.actions.${String(e.action).replace('access_control.', '')}`, { defaultValue: e.action })}</span>
                <span className={`block ${muted}`}>{e.description}</span>
              </td>
            </tr>
          ))}
          {entries && !entries.length ? <tr><td colSpan={4} className={`px-4 py-4 text-sm ${muted}`}>{t(`${K}.audit.none`)}</td></tr> : null}
        </tbody>
      </table>
    </section>
  );
}

function LicensesTab({ t, name, language, onOpen }) {
  const [rows, setRows] = useState(null);
  useEffect(() => { fetchFeatureLicenses().then((d) => setRows(d.licenses)).catch(() => setRows([])); }, []);
  return (
    <section className={`${panel} divide-y divide-gray-200 dark:divide-gray-800`}>
      {(rows || []).map((r) => (
        <button key={r.key} type="button" onClick={() => onOpen(r.key)} className="flex w-full flex-wrap items-center gap-3 p-4 text-start hover:bg-gray-50 dark:hover:bg-white/[0.03]">
          <span className="min-w-[12rem] flex-1">
            <span className="block text-sm font-semibold text-gray-900 dark:text-white">{name(r.key)}</span>
            <span className={`text-xs ${muted}`}>
              {r.license?.number ? `${r.license.type} · ${r.license.number} · ${r.license.region}${r.license.expiresAt ? ` · ${t(`${K}.license.expires`, { date: formatDate(r.license.expiresAt, language) })}` : ''}` : r.license?.status==='unavailable'?t('common.unavailable'):t(`${K}.license.noRecord`)}
            </span>
          </span>
          <LicenseChip feature={{ requiresLicense: true, license: r.license }} t={t} />
        </button>
      ))}
    </section>
  );
}
