import { AccountDashboardIntro } from '../components/AccountDashboardIntro';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Briefcase,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Globe2,
  Loader2,
  MapPinned,
  Save,
  Sparkles,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import api from '../api/axios';
import { useAuth } from '../hooks/useAuth';
import PlatformApprovalBanner from '../components/PlatformApprovalBanner';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '../lib/format';
import DashboardQuickLinks, { DASHBOARD_QUICK_LINKS } from '../components/DashboardQuickLinks';
import ConsultantSessionsSection from '../components/ConsultantSessionsSection';
import ConsultantEngagementsSection from '../components/ConsultantEngagementsSection';
import ConsultantPracticeSection from '../components/ConsultantPracticeSection';
import { deliverablesApi } from '../api/consultantDeliverables';
import i18next from 'i18next';
import { moneyMinor } from '../lib/moneyExact';
import { DEFAULT_CREDIT_CURRENCIES, getCreditMinorUnits, parseCreditMajorAmount } from '../lib/creditCurrency';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import '../styles/ConsultingExperience.css';
import './ConsultantWorkspace.css';

const STATUS_OPTIONS = [
  ['assigned', 'consultantContractorDashboard.referralStatus.assigned', 'Assigned'],
  ['intro_pending', 'consultantContractorDashboard.referralStatus.introPending', 'Intro pending'],
  ['intro_sent', 'consultantContractorDashboard.referralStatus.introSent', 'Intro sent'],
  ['discovery_scheduled', 'consultantContractorDashboard.referralStatus.discoveryScheduled', 'Discovery scheduled'],
  ['proposal_sent', 'consultantContractorDashboard.referralStatus.proposalSent', 'Proposal sent'],
  ['engaged', 'consultantContractorDashboard.referralStatus.engaged', 'Engaged'],
  ['won', 'consultantContractorDashboard.referralStatus.won', 'Won'],
  ['lost', 'consultantContractorDashboard.referralStatus.lost', 'Lost'],
  ['completed', 'consultantContractorDashboard.referralStatus.completed', 'Completed'],
  ['paused', 'consultantContractorDashboard.referralStatus.paused', 'Paused'],
  ['declined', 'consultantContractorDashboard.referralStatus.declined', 'Declined'],
];
const PAYING_STATUSES = new Set(['engaged', 'won']);

// 2026-12-12 Group 10 audit finding 1: only completable transitions are
// offered. The server sends the allowlist with the dashboard payload;
// this mirror is only a fallback for an older payload. proposal_sent
// and engaged are never manual targets: they happen through proposal
// send and client approval.
const REFERRAL_TRANSITIONS_FALLBACK = {
  assigned: ['intro_pending', 'paused', 'lost'],
  intro_pending: ['intro_sent', 'paused', 'lost'],
  intro_sent: ['discovery_scheduled', 'paused', 'lost'],
  discovery_scheduled: ['intro_sent', 'paused', 'lost'],
  proposal_sent: ['paused', 'lost'],
  engaged: ['won', 'completed', 'paused', 'lost'],
  won: ['completed', 'paused'],
  paused: ['lost'],
  lost: [],
  completed: [],
  declined: [],
};

// G10-1: payout status labels, keyed statically like STATUS_OPTIONS so the
// i18n gate can see every key.
const PAYOUT_STATUS_LABELS = {
  pending: ['consultantContractorDashboard.payouts.status.pending', 'Pending'],
  paid: ['consultantContractorDashboard.payouts.status.paid', 'Paid'],
  parked: ['consultantContractorDashboard.payouts.status.parked', 'Waiting'],
  failed: ['consultantContractorDashboard.payouts.status.failed', 'Needs attention'],
};

function centsToCurrency(cents) {
  return moneyMinor(cents, 'USD', i18next.language || 'en');
}

// D-1450: a session payout is in the currency its client paid; formatted in
// that currency's precision and never summed across currencies.
function payoutMoney(cents, currency) {
  return /^[A-Z]{3}$/.test(currency || '') ? moneyMinor(cents, currency, i18next.language || 'en') : '—';
}


function paidBreakdown(rows, amountKey) {
  const sums=new Map();
  let incomplete=false;
  for(const payout of rows) {
    if(payout.status!=='paid')continue;
    const code=payout.currency_code, amount=payout[amountKey];
    if(!/^[A-Z]{3}$/.test(code||'') || amount==null || !/^\d+$/.test(String(amount)) || (typeof amount==='number'&&!Number.isSafeInteger(amount))) {
      incomplete=true;continue;
    }
    sums.set(code,(sums.get(code)||0n)+BigInt(String(amount)));
  }
  const values=[...sums.entries()].map(([code,amount])=>payoutMoney(amount.toString(),code));
  if(incomplete)values.push('—');
  return values.length ? values.join(' · ') : '—';
}
function useRequestScope(){
  const active=useRef(true),epoch=useRef(currentAuthEpoch());
  useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
  return ()=>active.current&&isCurrentAuthEpoch(epoch.current);
}

function compactNumber(value) {
  if(value == null || !/^\d+$/.test(String(value))) return '—';
  return formatNumber(Number(value), {
    notation: 'compact',
    maximumFractionDigits: 1,
  });
}

function arrayToText(list) {
  return Array.isArray(list) ? list.join(', ') : '';
}

function DashboardCard({ icon: Icon, label, value, hint, tone = 'text-fg-white' }) {
  return (
    <div className="co-card p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-fg-gray-muted">{label}</span>
        <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-line-gray-800 bg-surf-gray-900/80">
          <Icon className="h-4.5 w-4.5 text-fg-gray" />
        </div>
      </div>
      <div className={`text-3xl font-semibold ${tone}`}>{value}</div>
      <p className="mt-2 text-sm leading-6 text-fg-gray-muted">{hint}</p>
    </div>
  );
}

const PROFILE_FIELDS = [
  ['Headline', 'headline', 'consultantContractorDashboard.profile.fields.headline', 'consultantContractorDashboard.profile.fields.headlinePlaceholder'],
  ['Bio', 'bio', 'consultantContractorDashboard.profile.fields.bio', 'consultantContractorDashboard.profile.fields.bioPlaceholder'],
  ['Home country', 'home_country', 'consultantContractorDashboard.profile.fields.homeCountry', 'consultantContractorDashboard.profile.fields.homeCountryPlaceholder'],
  ['Home region / state', 'home_region', 'consultantContractorDashboard.profile.fields.homeRegion', 'consultantContractorDashboard.profile.fields.homeRegionPlaceholder'],
  ['Home city', 'home_city', 'consultantContractorDashboard.profile.fields.homeCity', 'consultantContractorDashboard.profile.fields.homeCityPlaceholder'],
  ['Coverage countries', 'coverage_countries', 'consultantContractorDashboard.profile.fields.coverageCountries', 'consultantContractorDashboard.profile.fields.coverageCountriesPlaceholder'],
  ['Coverage regions', 'coverage_regions', 'consultantContractorDashboard.profile.fields.coverageRegions', 'consultantContractorDashboard.profile.fields.coverageRegionsPlaceholder'],
  ['Languages', 'languages', 'consultantContractorDashboard.profile.fields.languages', 'consultantContractorDashboard.profile.fields.languagesPlaceholder'],
  ['Specialties', 'specialties', 'consultantContractorDashboard.profile.fields.specialties', 'consultantContractorDashboard.profile.fields.specialtiesPlaceholder'],
  ['Timezone', 'timezone', 'consultantContractorDashboard.profile.fields.timezone', 'consultantContractorDashboard.profile.fields.timezonePlaceholder'],
  // Group 10 audit cycle, slice D (G10-34, item 21): the consultant's own
  // meeting-room URL. Bookings use this link; the client is never asked
  // to supply one.
  ['Default meeting link', 'default_meeting_link', 'consultantContractorDashboard.profile.fields.defaultMeetingLink', 'consultantContractorDashboard.profile.fields.defaultMeetingLinkPlaceholder'],
];

const PROFILE_NUMERIC_FIELDS = [
  ['Years experience', 'years_experience', 'consultantContractorDashboard.profile.fields.yearsExperience'],
  ['Default OxSteed cut (bps)', 'default_oxsteed_cut_bps', 'consultantContractorDashboard.profile.fields.defaultCut'],
  ['Referral limit', 'active_referral_limit', 'consultantContractorDashboard.profile.fields.referralLimit'],
  ['Minimum package cents', 'minimum_package_price_cents', 'consultantContractorDashboard.profile.fields.minimumPackageCents'],
];

const PROFILE_TOGGLES = [
  ['Accepting referrals', 'accepts_new_referrals', 'consultantContractorDashboard.profile.toggles.acceptingReferrals'],
  ['Virtual consulting', 'accepts_virtual_consulting', 'consultantContractorDashboard.profile.toggles.virtualConsulting'],
  ['Profile active', 'is_active', 'consultantContractorDashboard.profile.toggles.profileActive'],
];

// D-2291: precision-aware in the stored currency (JPY 0dp, KWD 3dp),
// never a blind divide-by-100 under a currency label.
function minorToMajorField(value,currency){
  if(value==null||!/^\d+$/.test(String(value))||!DEFAULT_CREDIT_CURRENCIES.includes(currency))return '';
  if(typeof value==='number'&&!Number.isSafeInteger(value))return '';
  const digits=getCreditMinorUnits(currency), minor=BigInt(String(value)), scale=10n**BigInt(digits);
  return digits?String(minor/scale)+'.'+String(minor%scale).padStart(digits,'0'):String(minor);
}
function centsToFriendly(cents, currency) {
  return payoutMoney(cents, currency);
}

// Group 10 item 509: portfolio manager on the contractor dashboard. The
// consultant adds, edits, hides, and removes portfolio items; public items
// appear on the public specialty profile (506), hidden ones never leave
// this workspace.
function PortfolioManager() {
  const current=useRequestScope(), actionLock=useRef(false);
  const [readReady,setReadReady]=useState(false),[readPending,setReadPending]=useState(true);
  const { t } = useTranslation();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ title: '', description: '', link_url: '', image_url: '', visibility: 'hidden', sort_order: '0' });
  const [editingId, setEditingId] = useState(null);

  async function load() {
    if(!current())return;
    setReadPending(true);setReadReady(false);
    try {
      setLoading(true);
      const { data } = await api.get('/consulting/contractor/portfolio');
      if(!current())return;
      if(!Array.isArray(data?.portfolio))throw Error("Invalid response");
      setItems(data?.portfolio || []);
      setReadReady(true);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || t('consultantContractorDashboard.portfolio.loadError'));
    } finally {
      if(current())setReadPending(false);
      setLoading(false);
    }
  }

  useEffect(() => { load(); }, []);

  function startEdit(item) {
    setEditingId(item.id);
    setForm({
      title: item.title || '',
      description: item.description || '',
      link_url: item.link_url || '',
      image_url: item.image_url || '',
      visibility: item.visibility || 'hidden',
      sort_order: String(item.sort_order ?? 0),
    });
  }

  function resetForm() {
    setEditingId(null);
    setForm({ title: '', description: '', link_url: '', image_url: '', visibility: 'hidden', sort_order: '0' });
  }

  async function save(event) {
    event.preventDefault();
    if(!current()||actionLock.current||!readReady)return;
    if (!form.title.trim()) return;
    setBusy(true);
    setError('');
    actionLock.current=true;
    try {
      if (editingId) await api.put(`/consulting/contractor/portfolio/${editingId}`, form);
      else await api.post('/consulting/contractor/portfolio', form);
      resetForm();
      await load();
    } catch (err) {
      setError(err.response?.data?.error || t('consultantContractorDashboard.portfolio.saveError'));
    } finally {
      actionLock.current=false;
      setBusy(false);
    }
  }

  async function remove(item) {
    if(!current()||actionLock.current||!readReady)return;
    setBusy(true);
    setError('');
    actionLock.current=true;
    try {
      await api.delete(`/consulting/contractor/portfolio/${item.id}`);
      await load();
    } catch (err) {
      setError(err.response?.data?.error || t('consultantContractorDashboard.portfolio.removeError'));
    } finally {
      actionLock.current=false;
      setBusy(false);
    }
  }

  const inputClass = 'co-input w-full';

  return (
    <div>
      {error ? <p role="alert" className="mb-3 text-sm text-fg-red-strong">{error}</p> : null}
      {loading ? (
        <p className="text-sm text-fg-gray-muted">{t('consultantContractorDashboard.portfolio.loading')}</p>
      ) : !readReady ? <button type="button" className="co-secondary" onClick={load} data-track="ui.c62ffb2364.38">{t("common.retry")}</button> : items.length ? (
        <ul className="space-y-3">
          {items.map((item) => (
            <li key={item.id} className="rounded-2xl border border-line-gray-800 bg-surf-hex-111318 px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-fg-white">{item.title}</p>
                <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] ${item.visibility === 'public' ? 'border-line-emerald-500/60 bg-emerald-500/10 text-fg-emerald' : 'border-line-gray-700 bg-surf-gray-900/70 text-fg-gray-muted'}`}>
                  {item.visibility === 'public' ? t('consultantContractorDashboard.portfolio.visiblePublic') : t('consultantContractorDashboard.portfolio.hidden')}
                </span>
              </div>
              {item.description ? <p className="mt-1 text-sm text-fg-gray-muted">{item.description}</p> : null}
              {item.link_url ? (
                <a href={item.link_url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-sm text-fg-indigo hover:text-fg-indigo-strong" data-track="ui.c62ffb2364.12">{item.link_url}</a>
              ) : null}
              <div className="mt-2 flex gap-3">
                <button type="button" onClick={() => startEdit(item)} className="text-xs font-semibold text-fg-orange hover:text-fg-orange-strong" data-track="ui.c62ffb2364.7">
                  {t('consultantContractorDashboard.portfolio.edit')}
                </button>
                <button type="button" disabled={busy||!readReady} onClick={() => remove(item)} className="text-xs font-semibold text-fg-red hover:text-fg-red-strong disabled:opacity-85" data-track="ui.c62ffb2364.8">
                  {t('consultantContractorDashboard.portfolio.remove')}
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-fg-gray-muted">{t('consultantContractorDashboard.portfolio.empty')}</p>
      )}

      <form onSubmit={save} className="mt-4 grid gap-3 rounded-2xl border border-line-gray-800 bg-surf-hex-111318 p-4" data-track="ui.c62ffb2364.13">
        <p className="text-sm font-semibold text-fg-white">{editingId ? t('consultantContractorDashboard.portfolio.editTitle') : t('consultantContractorDashboard.portfolio.addTitle')}</p>
        <input value={form.title} onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))} placeholder={t('consultantContractorDashboard.portfolio.fields.title')} className={inputClass} required maxLength={180} />
        <textarea value={form.description} onChange={(e) => setForm((prev) => ({ ...prev, description: e.target.value }))} placeholder={t('consultantContractorDashboard.portfolio.fields.description')} className={`${inputClass} min-h-[80px]`} maxLength={2000} />
        <input value={form.link_url} onChange={(e) => setForm((prev) => ({ ...prev, link_url: e.target.value }))} placeholder={t('consultantContractorDashboard.portfolio.fields.link')} className={inputClass} inputMode="url" maxLength={500} />
        <input value={form.image_url} onChange={(e) => setForm((prev) => ({ ...prev, image_url: e.target.value }))} placeholder={t('consultantContractorDashboard.portfolio.fields.image')} className={inputClass} inputMode="url" maxLength={500} />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
            {t('consultantContractorDashboard.portfolio.fields.visibility')}
            <select value={form.visibility} onChange={(e) => setForm((prev) => ({ ...prev, visibility: e.target.value }))} className={`${inputClass} mt-2 normal-case tracking-normal`}>
              <option value="public">{t('consultantContractorDashboard.portfolio.visiblePublic')}</option>
              <option value="hidden">{t('consultantContractorDashboard.portfolio.hidden')}</option>
            </select>
            <span className="mt-2 block text-xs normal-case tracking-normal text-fg-gray-muted">{t('consultantContractorDashboard.portfolio.hiddenByDefault')}</span>
          </label>
          <label className="block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
            {t('consultantContractorDashboard.portfolio.fields.order')}
            <input type="number" min="0" max="1000" value={form.sort_order} onChange={(e) => setForm((prev) => ({ ...prev, sort_order: e.target.value }))} className={`${inputClass} mt-2`} />
          </label>
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="submit" disabled={busy || !readReady || !form.title.trim()} className="inline-flex items-center gap-2 co-primary" data-track="ui.c62ffb2364.9">
            {busy ? t('consultantContractorDashboard.actions.saving') : editingId ? t('consultantContractorDashboard.portfolio.saveChanges') : t('consultantContractorDashboard.portfolio.add')}
          </button>
          {editingId && (
            <button type="button" onClick={resetForm} className="rounded-2xl border border-line-gray-700 bg-surf-gray-900 px-4 py-2.5 text-sm font-semibold text-fg-gray-strong" data-track="ui.c62ffb2364.10">
              {t('common.cancel')}
            </button>
          )}
        </div>
      </form>
    </div>
  );
}

function ReferralAttachments({ referral, userId, tx }) {
  const current=useRequestScope(), actionLock=useRef(false);
  const [readReady,setReadReady]=useState(false),[readPending,setReadPending]=useState(true);
  const { t } = useTranslation();
  const [attachments, setAttachments] = useState([]);
  const [visibility, setVisibility] = useState('consultant_only');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function loadAttachments() {
    if(!current())return;
    setReadPending(true);setReadReady(false);
    try {
      const { data } = await api.get(`/consulting/business-launch/requests/${encodeURIComponent(referral.id)}/attachments`);
      if(!current())return;
      if(!Array.isArray(data?.attachments))throw Error("Invalid response");
      setAttachments(data?.attachments || []);
      setReadReady(true);
      setError('');
    } catch (err) {
      setError(err.response?.data?.error || tx('consultantContractorDashboard.attachments.loadError', 'Attachments could not be loaded.'));
    }
    finally { if(current())setReadPending(false); }
  }

  useEffect(() => {
    loadAttachments();
  }, [referral.id]);

  async function uploadAttachment(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !current() || actionLock.current || !readReady) return;
    setBusy(true);
    setError('');
    actionLock.current=true;
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('visibility', visibility);
      await api.post(`/consulting/business-launch/requests/${encodeURIComponent(referral.id)}/attachments`, form);
      await loadAttachments();
    } catch (err) {
      setError(err.response?.data?.error || tx('consultantContractorDashboard.attachments.uploadError', 'Attachment upload failed.'));
    } finally {
      actionLock.current=false;
      setBusy(false);
    }
  }

  async function downloadAttachment(attachment) {
    if(!current())return;
    try {
      const { data } = await api.get(`/consulting/business-launch/attachments/${encodeURIComponent(attachment.id)}/download`);
      if (data?.url && current()) window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setError(err.response?.data?.error || tx('consultantContractorDashboard.attachments.downloadError', 'Attachment download failed.'));
    }
  }

  async function removeAttachment(attachment) {
    if(!current()||actionLock.current||!readReady)return;
    setBusy(true);
    setError('');
    actionLock.current=true;
    try {
      await api.delete(`/consulting/business-launch/attachments/${encodeURIComponent(attachment.id)}`);
      await loadAttachments();
    } catch (err) {
      setError(err.response?.data?.error || tx('consultantContractorDashboard.attachments.removeError', 'Attachment removal failed.'));
    } finally {
      actionLock.current=false;
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 rounded-2xl border border-line-gray-800 bg-surf-gray-900/45 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
            {tx('consultantContractorDashboard.attachments.label', 'Case attachments')}
          </p>
          <p className="mt-1 text-xs text-fg-gray-muted">
            {tx('consultantContractorDashboard.attachments.visibilityHint', 'Shared files are visible to the applicant; adviser-only files stay in this consultant workspace.')}
          </p>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-fg-gray-muted">
          <span>{tx('consultantContractorDashboard.attachments.shareAs', 'Share as')}</span>
          <select value={visibility} onChange={(event) => setVisibility(event.target.value)} disabled={busy} className="rounded-xl border border-line-gray-700 bg-surf-gray-900 px-2 py-1.5 text-xs text-fg-white">
            <option value="consultant_only">{tx('consultantContractorDashboard.attachments.consultantOnly', 'Consultant only')}</option>
            <option value="shared">{tx('consultantContractorDashboard.attachments.shared', 'Shared')}</option>
          </select>
        </label>
      </div>

      <div className="space-y-2">
        {(readReady?attachments:[]).map((attachment) => (
          <div key={attachment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-gray-800 bg-surf-hex-111318 px-3 py-2 text-xs">
            <span className="min-w-0 truncate text-fg-gray-strong">{attachment.originalName}</span>
            <span className="flex shrink-0 items-center gap-2">
              <span className="text-fg-gray-muted">{attachment.visibility === 'shared' ? tx('consultantContractorDashboard.attachments.shared', 'Shared') : tx('consultantContractorDashboard.attachments.consultantOnly', 'Consultant only')}</span>
              <button type="button" onClick={() => downloadAttachment(attachment)} className="font-semibold text-fg-indigo hover:text-fg-indigo-strong" data-track="ui.c62ffb2364.5">
                {t('businessLaunchAttachments.download')}
              </button>
              {String(attachment.uploadedBy) === String(userId) && (
                <button type="button" disabled={busy} onClick={() => removeAttachment(attachment)} className="font-semibold text-fg-orange hover:text-fg-orange-strong disabled:opacity-85" data-track="ui.c62ffb2364.6">
                  {t('businessLaunchAttachments.remove')}
                </button>
              )}
            </span>
          </div>
        ))}
        {readReady&&!attachments.length&&!error ? <p className="text-xs text-fg-gray-muted">{tx('consultantContractorDashboard.attachments.empty', 'No case attachments yet.')}</p> : null}
        {readPending?<p role="status">{t("common.loading")}</p>:null}{error ? <p role="alert" className="text-xs text-fg-orange-strong">{error}</p> : null}{!readReady&&!readPending&&<button className="co-secondary" type="button" onClick={loadAttachments} data-track="ui.c62ffb2364.39">{t("common.retry")}</button>}
      </div>

      <label className="mt-3 inline-flex cursor-pointer items-center rounded-xl border border-line-gray-700 bg-surf-gray-900 px-3 py-2 text-xs font-semibold text-fg-gray-strong transition hover:border-gray-500">
        {busy ? tx('consultantContractorDashboard.attachments.uploading', 'Uploading…') : tx('consultantContractorDashboard.attachments.add', 'Add attachment')}
        <input type="file" className="sr-only" onChange={uploadAttachment} disabled={busy||!readReady} accept="image/*,application/pdf,.doc,.docx" />
      </label>
    </div>
  );
}

// Group 10 Slice B (512/513/515): screen one assigned inquiry.
// Fit assessment is advisory; a conflict declaration blocks forward
// moves on the referral until cleared or the referral is declined (D-105).
function ReferralScreening({ referralId, tx }) {
  const current=useRequestScope(), actionLock=useRef(false);
  const [readReady,setReadReady]=useState(false),[readPending,setReadPending]=useState(true);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [templates, setTemplates] = useState([]);
  const [fit, setFit] = useState({ budget_fit: '', scope_fit: '', timing_fit: '', overall_fit: '', decision: 'fit', notes: '' });
  const [conflict, setConflict] = useState({ has_conflict: false, description: '' });
  const [savedConflict, setSavedConflict] = useState(null);
  const [clearanceReason, setClearanceReason] = useState('');
  const [messages, setMessages] = useState([]);
  const [replyTemplateId, setReplyTemplateId] = useState('');
  const [replySubject, setReplySubject] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [savingFit, setSavingFit] = useState(false);
  const [savingConflict, setSavingConflict] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [savedNote, setSavedNote] = useState('');

  async function loadScreen() {
    if(!current())return;
    setReadPending(true);setReadReady(false);
    try {
      setLoading(true);
      setError('');
      const [{ data: screen }, { data: templateList }] = await Promise.all([
        api.get(`/consulting/contractor/referrals/${referralId}/screen`),
        api.get('/consulting/contractor/inquiry-templates'),
      ]);
      if(!current())return;
      if(!screen||!Array.isArray(screen.messages)||!Array.isArray(templateList?.templates))throw Error("Invalid response");
      if (!screen.fit) setFit({budget_fit:'',scope_fit:'',timing_fit:'',overall_fit:'',decision:'fit',notes:''});
      if (screen.fit) {
        setFit({
          budget_fit: screen.fit.budget_fit ?? '',
          scope_fit: screen.fit.scope_fit ?? '',
          timing_fit: screen.fit.timing_fit ?? '',
          overall_fit: screen.fit.overall_fit ?? '',
          decision: screen.fit.decision || 'fit',
          notes: screen.fit.notes || '',
        });
      }
      if (screen.conflict) {
        setConflict({
          has_conflict: Boolean(screen.conflict.has_conflict),
          description: screen.conflict.description || '',
        });
        setSavedConflict({
          has_conflict: Boolean(screen.conflict.has_conflict),
          description: screen.conflict.description || '',
        });
      } else {
        setConflict({has_conflict:false,description:''});
        setSavedConflict(null);
      }
      setMessages(screen.messages || []);
      setTemplates(templateList.templates || []);
      setReadReady(true);
    } catch (err) {
      setError(err.response?.data?.error || tx('consultantContractorDashboard.screening.loadError', 'Failed to load screening.'));
    } finally {
      if(current())setReadPending(false);
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) loadScreen();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, referralId]);

  const scoreValue = (value) => (value === '' ? null : Number(value));

  async function saveFit() {
    if(!current()||actionLock.current||!readReady)return;
    actionLock.current=true;
    try {
      setSavingFit(true);
      setSavedNote('');
      const { data } = await api.post(`/consulting/contractor/referrals/${referralId}/fit`, {
        budget_fit: scoreValue(fit.budget_fit),
        scope_fit: scoreValue(fit.scope_fit),
        timing_fit: scoreValue(fit.timing_fit),
        overall_fit: scoreValue(fit.overall_fit),
        decision: fit.decision,
        notes: fit.notes,
      });
      setFit((prev) => ({ ...prev, ...data.fit, budget_fit: data.fit.budget_fit ?? '', scope_fit: data.fit.scope_fit ?? '', timing_fit: data.fit.timing_fit ?? '', overall_fit: data.fit.overall_fit ?? '' }));
      setSavedNote(tx('consultantContractorDashboard.screening.fitSaved', 'Fit assessment saved.'));
    } catch (err) {
      setError(err.response?.data?.error || tx('consultantContractorDashboard.screening.saveError', 'Failed to save.'));
    } finally {
      actionLock.current=false;
      setSavingFit(false);
    }
  }

  const clearingConflict = savedConflict?.has_conflict === true && conflict.has_conflict === false;

  async function saveConflict() {
    if(!current()||actionLock.current||!readReady)return;
    actionLock.current=true;
    try {
      setSavingConflict(true);
      setSavedNote('');
      const { data } = await api.post(`/consulting/contractor/referrals/${referralId}/conflict`, {
        has_conflict: conflict.has_conflict,
        description: conflict.description,
        clearance_reason: clearingConflict ? clearanceReason.trim() : undefined,
      });
      setConflict({ has_conflict: Boolean(data.conflict.has_conflict), description: data.conflict.description || '' });
      setSavedConflict({ has_conflict: Boolean(data.conflict.has_conflict), description: data.conflict.description || '' });
      setClearanceReason('');
      setSavedNote(tx('consultantContractorDashboard.screening.conflictSaved', 'Conflict declaration saved.'));
    } catch (err) {
      setError(err.response?.data?.error || tx('consultantContractorDashboard.screening.saveError', 'Failed to save.'));
    } finally {
      actionLock.current=false;
      setSavingConflict(false);
    }
  }

  function applyTemplate(templateId) {
    setReplyTemplateId(templateId);
    const template = templates.find((entry) => entry.id === templateId);
    if (template) {
      setReplySubject(template.subject || '');
      setReplyBody(template.body_plain || '');
    }
  }

  async function sendReply() {
    if(!current()||actionLock.current||!readReady)return;
    actionLock.current=true;
    try {
      setSendingReply(true);
      setSavedNote('');
      const { data } = await api.post(`/consulting/contractor/referrals/${referralId}/reply`, {
        template_id: replyTemplateId || undefined,
        subject: replySubject,
        body_plain: replyBody,
      });
      setMessages((prev) => [...prev, data.message]);
      setReplyTemplateId('');
      setReplySubject('');
      setReplyBody('');
      setSavedNote(tx('consultantContractorDashboard.screening.replySent', 'Reply sent.'));
    } catch (err) {
      setError(err.response?.data?.error || tx('consultantContractorDashboard.screening.saveError', 'Failed to save.'));
    } finally {
      actionLock.current=false;
      setSendingReply(false);
    }
  }

  const scoreOptions = ['', 1, 2, 3, 4, 5];
  const inputClass = 'co-input w-full';
  const labelClass = 'mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted';

  return (
    <div className="mt-4 rounded-2xl border border-line-gray-800 bg-surf-gray-900/50 p-4">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between text-left text-sm font-semibold text-fg-white"
        aria-expanded={open} data-track="ui.c62ffb2364.14"
      >
        <span>{tx('consultantContractorDashboard.screening.title', 'Screen this inquiry')}</span>
        <span className="text-xs font-normal text-fg-gray-muted">{open ? tx('consultantContractorDashboard.screening.hide', 'Hide') : tx('consultantContractorDashboard.screening.show', 'Show')}</span>
      </button>
      {open && (
        <div className="mt-4 space-y-5">
          {error && <p role="alert" className="text-sm text-fg-red">{error}</p>}
          {savedNote && <p role="status" className="text-sm text-fg-emerald">{savedNote}</p>}
          {(loading||readPending) ? (
            <p className="text-sm text-fg-gray-muted">{tx('consultantContractorDashboard.screening.loading', 'Loading…')}</p>
          ) : !readReady ? <button type="button" className="co-secondary" onClick={loadScreen} data-track="ui.c62ffb2364.40">{tx("common.retry","Retry")}</button> : (
            <>
              <section>
                <h4 className="mb-3 text-sm font-semibold text-fg-white">{tx('consultantContractorDashboard.screening.fitTitle', 'Fit assessment')}</h4>
                <p className="mb-3 text-xs leading-5 text-fg-gray-muted">{tx('consultantContractorDashboard.screening.fitHint', 'Advisory only. A fit assessment never blocks scheduling or accepting the referral.')}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {[['budget_fit', 'consultantContractorDashboard.screening.fitBudget', 'Budget fit'], ['scope_fit', 'consultantContractorDashboard.screening.fitScope', 'Scope fit'], ['timing_fit', 'consultantContractorDashboard.screening.fitTiming', 'Timing fit'], ['overall_fit', 'consultantContractorDashboard.screening.fitOverall', 'Overall fit']].map(([field, key, fallback]) => (
                    <div key={field}>
                      <label className={labelClass} htmlFor={`${referralId}-${field}`}>{tx(key, fallback)}</label>
                      <select id={`${referralId}-${field}`} value={fit[field]} onChange={(event) => setFit((prev) => ({ ...prev, [field]: event.target.value }))} className={inputClass}>
                        {scoreOptions.map((option) => (
                          <option key={String(option)} value={option}>{option === '' ? '—' : option}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
                <div className="mt-3">
                  <label className={labelClass} htmlFor={`${referralId}-decision`}>{tx('consultantContractorDashboard.screening.fitDecision', 'Decision')}</label>
                  <select id={`${referralId}-decision`} value={fit.decision} onChange={(event) => setFit((prev) => ({ ...prev, decision: event.target.value }))} className={inputClass}>
                    <option value="fit">{tx('consultantContractorDashboard.screening.fitDecisionFit', 'Good fit')}</option>
                    <option value="no_fit">{tx('consultantContractorDashboard.screening.fitDecisionNoFit', 'Not a fit')}</option>
                    <option value="needs_info">{tx('consultantContractorDashboard.screening.fitDecisionNeedsInfo', 'Needs more info')}</option>
                  </select>
                </div>
                <div className="mt-3">
                  <label className={labelClass} htmlFor={`${referralId}-fit-notes`}>{tx('consultantContractorDashboard.screening.fitNotes', 'Notes')}</label>
                  <textarea id={`${referralId}-fit-notes`} value={fit.notes} onChange={(event) => setFit((prev) => ({ ...prev, notes: event.target.value }))} className="min-h-[80px] w-full rounded-2xl border border-line-gray-700 bg-surf-gray-900 px-3 py-3 text-sm text-fg-white outline-none transition focus:border-line-orange-500" placeholder={tx('consultantContractorDashboard.screening.fitNotesPlaceholder', 'Why this is or is not a fit.')} />
                </div>
                <button type="button" onClick={saveFit} disabled={savingFit} className="mt-3 inline-flex items-center gap-2 co-primary" data-track="ui.c62ffb2364.15">
                  {savingFit ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {tx('consultantContractorDashboard.screening.fitSave', 'Save fit assessment')}
                </button>
              </section>

              <section>
                <h4 className="mb-3 text-sm font-semibold text-fg-white">{tx('consultantContractorDashboard.screening.conflictTitle', 'Conflict of interest')}</h4>
                {conflict.has_conflict && (
                  <p role="alert" className="mb-3 rounded-xl border border-line-amber-500/75 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-fg-amber-strong">
                    {tx('consultantContractorDashboard.screening.conflictBlocks', 'An open conflict blocks moving this referral forward until you clear it or decline the referral.')}
                  </p>
                )}
                {!savedConflict && (
                  <p role="status" className="mb-3 rounded-xl border border-line-amber-500/75 bg-amber-500/10 px-3 py-2 text-xs leading-5 text-fg-amber-strong">
                    {tx('consultantContractorDashboard.screening.conflictRequired', 'A conflict declaration is required before you can accept or move this referral forward. Save one here first.')}
                  </p>
                )}
                <label className="flex items-start gap-2 text-sm text-fg-gray">
                  <input type="checkbox" checked={conflict.has_conflict} onChange={(event) => setConflict((prev) => ({ ...prev, has_conflict: event.target.checked }))} className="mt-1 h-4 w-4 accent-orange-500" data-track="ui.c62ffb2364.16" />
                  {tx('consultantContractorDashboard.screening.conflictHas', 'I have a conflict of interest with this inquiry')}
                </label>
                <div className="mt-3">
                  <label className={labelClass} htmlFor={`${referralId}-conflict-desc`}>{tx('consultantContractorDashboard.screening.conflictDescription', 'Description')}</label>
                  <textarea id={`${referralId}-conflict-desc`} value={conflict.description} onChange={(event) => setConflict((prev) => ({ ...prev, description: event.target.value }))} className="min-h-[80px] w-full rounded-2xl border border-line-gray-700 bg-surf-gray-900 px-3 py-3 text-sm text-fg-white outline-none transition focus:border-line-orange-500" placeholder={tx('consultantContractorDashboard.screening.conflictDescriptionPlaceholder', 'Describe the conflict, for example a competing client or a personal relationship.')} />
                </div>
                {clearingConflict && (
                  <div className="mt-3">
                    <label className={labelClass} htmlFor={`${referralId}-conflict-clearance`}>{tx('consultantContractorDashboard.screening.conflictClearanceReason', 'Why is this conflict cleared?')}</label>
                    <textarea id={`${referralId}-conflict-clearance`} value={clearanceReason} onChange={(event) => setClearanceReason(event.target.value)} className="min-h-[80px] w-full rounded-2xl border border-line-gray-700 bg-surf-gray-900 px-3 py-3 text-sm text-fg-white outline-none transition focus:border-line-orange-500" placeholder={tx('consultantContractorDashboard.screening.conflictClearanceReasonPlaceholder', 'For example, the competing engagement ended. This reason is recorded.')} />
                  </div>
                )}
                <button type="button" onClick={saveConflict} disabled={savingConflict || (clearingConflict && clearanceReason.trim().length < 10)} className="mt-3 inline-flex items-center gap-2 co-primary" data-track="ui.c62ffb2364.17">
                  {savingConflict ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {tx('consultantContractorDashboard.screening.conflictSave', 'Save declaration')}
                </button>
              </section>

              <section>
                <div data-mobile-composer="dock" className="mobile-composer-flow">
                <h4 className="mb-3 text-sm font-semibold text-fg-white">{tx('consultantContractorDashboard.screening.replyTitle', 'Reply to the inquiry')}</h4>
                <div>
                  <label className={labelClass} htmlFor={`${referralId}-template`}>{tx('consultantContractorDashboard.screening.replyTemplate', 'Template')}</label>
                  <select id={`${referralId}-template`} value={replyTemplateId} onChange={(event) => applyTemplate(event.target.value)} className={inputClass}>
                    <option value="">{tx('consultantContractorDashboard.screening.replyTemplateCustom', 'Custom message')}</option>
                    {templates.map((template) => (
                      <option key={template.id} value={template.id}>{template.name}</option>
                    ))}
                  </select>
                </div>
                <div className="mt-3">
                  <label className={labelClass} htmlFor={`${referralId}-reply-subject`}>{tx('consultantContractorDashboard.screening.replySubject', 'Subject')}</label>
                  <input id={`${referralId}-reply-subject`} type="text" value={replySubject} onChange={(event) => setReplySubject(event.target.value)} className={inputClass} />
                </div>
                <div className="mt-3">
                  <label className={labelClass} htmlFor={`${referralId}-reply-body`}>{tx('consultantContractorDashboard.screening.replyBody', 'Message')}</label>
                  <textarea id={`${referralId}-reply-body`} value={replyBody} onChange={(event) => setReplyBody(event.target.value)} className="min-h-[110px] w-full rounded-2xl border border-line-gray-700 bg-surf-gray-900 px-3 py-3 text-sm text-fg-white outline-none transition focus:border-line-orange-500" />
                </div>
                <button type="button" onClick={sendReply} disabled={sendingReply || !replySubject.trim() || !replyBody.trim()} className="mt-3 inline-flex items-center gap-2 co-primary" data-track="ui.c62ffb2364.18">
                  {sendingReply ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {tx('consultantContractorDashboard.screening.replySend', 'Send reply')}
                </button>
                </div>
                <div className="mt-4">
                  <h5 className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{tx('consultantContractorDashboard.screening.messagesTitle', 'Message history')}</h5>
                  {messages.length ? (
                    <ul className="space-y-2">
                      {messages.map((message) => (
                        <li key={message.id} className="rounded-xl border border-line-gray-800 bg-surf-gray-900/70 px-3 py-2">
                          <p className="text-sm font-semibold text-fg-white">{message.subject}</p>
                          <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-fg-gray-muted">{message.message_plain}</p>
                          <p className="mt-1 text-xs text-fg-gray-muted">
                            {message.author_role === 'consultant'
                              ? tx('consultantContractorDashboard.screening.messageFromConsultant', 'From you')
                              : tx('consultantContractorDashboard.screening.messageFromTeam', 'From the OxSteed team')}
                            {' • '}{new Date(message.created_at).toLocaleString()}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-fg-gray-muted">{tx('consultantContractorDashboard.screening.messagesEmpty', 'No messages yet.')}</p>
                  )}
                </div>
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// Group 10 Slice D (521-525): agree on work. Versioned engagement
// proposals on the referral. The assigned consultant drafts the offer
// (scope, price, deliverables, exclusions), sends it, and withdraws it;
// the client approves or rejects from the launch status page. Sent
// versions are immutable: a change means a new version, and sending
// supersedes the previous sent one (D-112). An open conflict blocks the
// send (D-105).
const PROPOSAL_DELIVERABLE_TYPES = [
  'sop', 'contract', 'financial_tracker', 'marketing_plan',
  'team_structure', 'operational_manual', 'other',
];

function emptyDeliverable() {
  return { title: '', description: '', deliverable_type: 'other', due_date: '' };
}

function ReferralProposal({ referralId, tx, onProposalChanged }) {
  const current=useRequestScope(), actionLock=useRef(false);
  const [readReady,setReadReady]=useState(false),[readPending,setReadPending]=useState(true);
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [savedNote, setSavedNote] = useState('');
  const [proposals, setProposals] = useState([]);
  const [expandedId, setExpandedId] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ title: '', scope_summary: '', price_amount: '', currency: 'USD', is_free: false, deliverables: [emptyDeliverable()], exclusions: [''] });
  const [saving, setSaving] = useState(false);
  const [sendingId, setSendingId] = useState(null);
  const [withdrawingId, setWithdrawingId] = useState(null);
  const [confirmingWithdrawId, setConfirmingWithdrawId] = useState(null);

  const inputClass = 'co-input w-full';
  const labelClass = 'mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted';

  async function loadProposals() {
    if(!current())return;
    setReadPending(true);setReadReady(false);
    try {
      setLoading(true);
      setError('');
      const { data } = await api.get(`/consulting/contractor/referrals/${referralId}/proposals`);
      if(!current())return;
      if(!Array.isArray(data?.proposals))throw Error("Invalid response");
      setProposals(data.proposals || []);
      setReadReady(true);
    } catch (err) {
      setError(err.response?.data?.error || tx('consultantProposal.loadError', 'Failed to load proposals.'));
    } finally {
      if(current())setReadPending(false);
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) loadProposals();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, referralId]);

  const draft = proposals.find((proposal) => proposal.status === 'draft') || null;
  const sent = proposals.find((proposal) => proposal.status === 'sent') || null;

  function startNewDraft() {
    setEditingId('new');
    setForm({ title: '', scope_summary: '', price_amount: '', currency: 'USD', is_free: false, deliverables: [emptyDeliverable()], exclusions: [''] });
    setSavedNote('');
    setError('');
  }

  function startEdit(proposal) {
    setEditingId(proposal.id);
    setForm({
      title: proposal.title || '',
      scope_summary: proposal.scope_summary || '',
      price_amount: proposal.price_cents === null || proposal.price_cents === undefined
        ? ''
        : minorToMajorField(proposal.price_cents,proposal.currency),
      currency: proposal.currency || 'USD',
      is_free: proposal.is_free === true,
      deliverables: (proposal.deliverables || []).map((item) => ({
        title: item.title || '',
        description: item.description || '',
        deliverable_type: item.deliverable_type || 'other',
        due_date: item.due_date ? String(item.due_date).slice(0, 10) : '',
      })),
      exclusions: (proposal.exclusions || []).map((item) => item.exclusion_text || ''),
    });
    setSavedNote('');
    setError('');
  }

  function cancelEdit() {
    setEditingId(null);
    setError('');
  }

  function formPayload() {
    // D-2291: the price is entered in the chosen currency's major
    // units and parsed at that currency's precision; zero only with
    // the explicit free flag. Never send invalid major units as minor units.
    const price = form.is_free
      ? 0
      : form.price_amount === ''
        ? null
        : parseCreditMajorAmount(form.price_amount, form.currency);
    return {
      title: form.title,
      scope_summary: form.scope_summary,
      price_cents: price,
      currency: form.currency,
      is_free: form.is_free,
      deliverables: form.deliverables
        .filter((item) => item.title.trim() !== '')
        .map((item) => ({
          title: item.title,
          description: item.description,
          deliverable_type: item.deliverable_type,
          due_date: item.due_date || null,
        })),
      exclusions: form.exclusions.filter((text) => text.trim() !== ''),
    };
  }

  async function saveDraft() {
    if(!current()||actionLock.current||!readReady)return;
    actionLock.current=true;
    try {
      setSaving(true);
      setSavedNote('');
      setError('');
      const payload = formPayload();
      if(!form.is_free&&form.price_amount!==''&&payload.price_cents===null){setError(tx('consultingWorkspace.invalidProposalPrice','Enter a valid amount for the selected currency.'));return;}
      let saved;
      if (editingId === 'new') {
        ({ data: saved } = await api.post(`/consulting/contractor/referrals/${referralId}/proposals`, payload));
      } else {
        ({ data: saved } = await api.put(`/consulting/contractor/referrals/${referralId}/proposals/${editingId}`, payload));
      }
      setEditingId(null);
      setSavedNote(tx('consultantProposal.draftSaved', 'Draft saved.'));
      await loadProposals();
      return saved?.proposal;
    } catch (err) {
      setError(err.response?.data?.error || tx('consultantProposal.saveError', 'Failed to save the draft.'));
      return null;
    } finally {
      actionLock.current=false;
      setSaving(false);
    }
  }

  async function sendProposal(proposalId) {
    if(!current()||actionLock.current||!readReady)return;
    actionLock.current=true;
    try {
      setSendingId(proposalId);
      setSavedNote('');
      setError('');
      await api.post(`/consulting/contractor/referrals/${referralId}/proposals/${proposalId}/send`);
      setSavedNote(tx('consultantProposal.sent', 'Proposal sent to the client.'));
      await loadProposals();
      if (onProposalChanged) onProposalChanged();
    } catch (err) {
      setError(err.response?.data?.error || err.response?.data?.message || tx('consultantProposal.saveError', 'Failed to save the draft.'));
    } finally {
      actionLock.current=false;
      setSendingId(null);
    }
  }

  async function withdrawProposal(proposalId) {
    if(!current()||actionLock.current||!readReady)return;
    actionLock.current=true;
    try {
      setWithdrawingId(proposalId);
      setSavedNote('');
      setError('');
      await api.post(`/consulting/contractor/referrals/${referralId}/proposals/${proposalId}/withdraw`);
      setConfirmingWithdrawId(null);
      setSavedNote(tx('consultantProposal.withdrawn', 'Proposal withdrawn.'));
      await loadProposals();
      if (onProposalChanged) onProposalChanged();
    } catch (err) {
      setError(err.response?.data?.error || tx('consultantProposal.saveError', 'Failed to save the draft.'));
    } finally {
      actionLock.current=false;
      setWithdrawingId(null);
    }
  }

  function statusBadge(status) {
    const colors = {
      draft: 'border-line-gray-700 bg-surf-gray-900/70 text-fg-gray',
      sent: 'border-line-sky-500/65 bg-sky-500/10 text-fg-sky-strong',
      approved: 'border-line-emerald-500/65 bg-emerald-500/10 text-fg-emerald-strong',
      rejected: 'border-line-red-500/65 bg-red-500/10 text-fg-red-strong',
      withdrawn: 'border-line-gray-700 bg-surf-gray-900/70 text-fg-gray-muted',
      superseded: 'border-line-gray-700 bg-surf-gray-900/70 text-fg-gray-muted',
    };
    return (
      <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] ${colors[status] || colors.draft}`}>
        {tx(`consultantProposal.status.${status}`, status.replace(/_/g, ' '))}
      </span>
    );
  }

  function updateDeliverable(index, patch) {
    setForm((prev) => ({
      ...prev,
      deliverables: prev.deliverables.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    }));
  }

  return (
    <div className="mt-4 rounded-2xl border border-line-gray-800 bg-surf-gray-900/50 p-4">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between text-left text-sm font-semibold text-fg-white"
        aria-expanded={open} data-track="ui.c62ffb2364.22"
      >
        <span>{tx('consultantProposal.title', 'Engagement proposal')}</span>
        <span className="text-xs font-normal text-fg-gray-muted">
          {sent
            ? tx('consultantProposal.sentVersion', 'Version {{version}} sent', { version: sent.version })
            : draft
              ? tx('consultantProposal.draftVersion', 'Draft version {{version}}', { version: draft.version })
              : open
                ? tx('consultantProposal.hide', 'Hide')
                : tx('consultantProposal.show', 'Show')}
        </span>
      </button>
      {open && (
        <div className="mt-4 space-y-5">
          {error && <p role="alert" className="text-sm text-fg-red">{error}</p>}
          {savedNote && <p role="status" className="text-sm text-fg-emerald">{savedNote}</p>}
          {(loading||readPending) ? (
            <p className="text-sm text-fg-gray-muted">{tx('consultantProposal.loading', 'Loading…')}</p>
          ) : !readReady ? <button type="button" className="co-secondary" onClick={loadProposals} data-track="ui.c62ffb2364.41">{tx("common.retry","Retry")}</button> : (
            <>
              {editingId !== null && (
                <section>
                  <h4 className="mb-3 text-sm font-semibold text-fg-white">
                    {editingId === 'new'
                      ? tx('consultantProposal.newTitle', 'New proposal version')
                      : tx('consultantProposal.editTitle', 'Edit draft')}
                  </h4>
                  <p className="mb-3 text-xs leading-5 text-fg-gray-muted">
                    {tx('consultantProposal.formHint', 'A sent proposal cannot be edited. Send a new version instead; it supersedes the one the client already has.')}
                  </p>
                  <div className="space-y-3">
                    <div>
                      <label className={labelClass} htmlFor={`${referralId}-proposal-title`}>{tx('consultantProposal.fieldTitle', 'Title')}</label>
                      <input id={`${referralId}-proposal-title`} type="text" value={form.title} onChange={(event) => setForm((prev) => ({ ...prev, title: event.target.value }))} className={inputClass} placeholder={tx('consultantProposal.titlePlaceholder', 'Business launch engagement')} />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor={`${referralId}-proposal-scope`}>{tx('consultantProposal.fieldScope', 'Scope summary')}</label>
                      <textarea id={`${referralId}-proposal-scope`} value={form.scope_summary} onChange={(event) => setForm((prev) => ({ ...prev, scope_summary: event.target.value }))} className="min-h-[90px] w-full rounded-2xl border border-line-gray-700 bg-surf-gray-900 px-3 py-3 text-sm text-fg-white outline-none transition focus:border-line-orange-500" placeholder={tx('consultantProposal.scopePlaceholder', 'What the engagement covers, in plain language.')} />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label className={labelClass} htmlFor={`${referralId}-proposal-price`}>{t('consultantProposal.fieldPrice')}</label>
                        <input id={`${referralId}-proposal-price`} type="number" min="0" step="any" value={form.is_free ? '0' : form.price_amount} disabled={form.is_free} onChange={(event) => setForm((prev) => ({ ...prev, price_amount: event.target.value }))} className={inputClass} placeholder="0.00" />
                      </div>
                      <div>
                        <label className={labelClass} htmlFor={`${referralId}-proposal-currency`}>{t('consultantProposal.fieldCurrency')}</label>
                        <select id={`${referralId}-proposal-currency`} value={form.currency} onChange={(event) => setForm((prev) => ({ ...prev, currency: event.target.value }))} className={inputClass}>
                          {DEFAULT_CREDIT_CURRENCIES.map((code) => (
                            <option key={code} value={code}>{code}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-sm text-fg-gray">
                      <input type="checkbox" checked={form.is_free} onChange={(event) => setForm((prev) => ({ ...prev, is_free: event.target.checked }))} className="h-4 w-4 accent-orange-500" data-track="ui.c62ffb2364.37" />
                      {t('consultantProposal.freeLabel')}
                    </label>
                    <div>
                      <h5 className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{tx('consultantProposal.deliverablesTitle', 'Deliverables')}</h5>
                      <div className="space-y-3">
                        {form.deliverables.map((item, index) => (
                          <div key={index} className="rounded-2xl border border-line-gray-800 bg-surf-gray-900/70 p-3">
                            <div className="grid gap-2 sm:grid-cols-2">
                              <input type="text" value={item.title} onChange={(event) => updateDeliverable(index, { title: event.target.value })} className={inputClass} placeholder={tx('consultantProposal.deliverableTitlePlaceholder', 'Deliverable title')} aria-label={tx('consultantProposal.deliverableTitlePlaceholder', 'Deliverable title')} />
                              <select value={item.deliverable_type} onChange={(event) => updateDeliverable(index, { deliverable_type: event.target.value })} className={inputClass} aria-label={tx('consultantProposal.deliverableType', 'Type')}>
                                {PROPOSAL_DELIVERABLE_TYPES.map((type) => (
                                  <option key={type} value={type}>{tx(`consultantProposal.deliverableTypes.${type}`, type.replace(/_/g, ' '))}</option>
                                ))}
                              </select>
                            </div>
                            <input type="date" value={item.due_date} onChange={(event) => updateDeliverable(index, { due_date: event.target.value })} className={`${inputClass} mt-2`} aria-label={tx('consultantProposal.deliverableDue', 'Due date')} />
                            <textarea value={item.description} onChange={(event) => updateDeliverable(index, { description: event.target.value })} className="mt-2 min-h-[60px] co-input w-full" placeholder={tx('consultantProposal.deliverableDescriptionPlaceholder', 'What the client receives.')} aria-label={tx('consultantProposal.deliverableDescriptionPlaceholder', 'What the client receives.')} />
                            {form.deliverables.length > 1 && (
                              <button type="button" onClick={() => setForm((prev) => ({ ...prev, deliverables: prev.deliverables.filter((_, i) => i !== index) }))} className="mt-2 text-xs font-semibold text-fg-red hover:text-fg-red-strong" data-track="ui.c62ffb2364.23">
                                {tx('consultantProposal.removeDeliverable', 'Remove deliverable')}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                      <button type="button" onClick={() => setForm((prev) => ({ ...prev, deliverables: [...prev.deliverables, emptyDeliverable()] }))} className="mt-2 inline-flex items-center gap-2 rounded-2xl border border-line-gray-700 px-3 py-2 text-sm font-semibold text-fg-gray-strong transition hover:bg-surf-gray-800" data-track="ui.c62ffb2364.24">
                        {tx('consultantProposal.addDeliverable', 'Add deliverable')}
                      </button>
                    </div>
                    <div>
                      <h5 className="mb-2 text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{tx('consultantProposal.exclusionsTitle', 'Scope exclusions')}</h5>
                      <p className="mb-2 text-xs leading-5 text-fg-gray-muted">{tx('consultantProposal.exclusionsHint', 'Name what is not included, so the client never assumes it is.')}</p>
                      <div className="space-y-2">
                        {form.exclusions.map((text, index) => (
                          <div key={index} className="flex gap-2">
                            <input type="text" value={text} onChange={(event) => setForm((prev) => ({ ...prev, exclusions: prev.exclusions.map((entry, i) => (i === index ? event.target.value : entry)) }))} className={inputClass} placeholder={tx('consultantProposal.exclusionPlaceholder', 'Not included: …')} aria-label={tx('consultantProposal.exclusionPlaceholder', 'Not included: …')} />
                            {form.exclusions.length > 1 && (
                              <button type="button" onClick={() => setForm((prev) => ({ ...prev, exclusions: prev.exclusions.filter((_, i) => i !== index) }))} className="shrink-0 rounded-2xl border border-line-gray-700 px-3 text-sm font-semibold text-fg-gray hover:bg-surf-gray-800" aria-label={tx('consultantProposal.removeExclusion', 'Remove exclusion')} data-track="ui.c62ffb2364.25">×</button>
                            )}
                          </div>
                        ))}
                      </div>
                      <button type="button" onClick={() => setForm((prev) => ({ ...prev, exclusions: [...prev.exclusions, ''] }))} className="mt-2 inline-flex items-center gap-2 rounded-2xl border border-line-gray-700 px-3 py-2 text-sm font-semibold text-fg-gray-strong transition hover:bg-surf-gray-800" data-track="ui.c62ffb2364.26">
                        {tx('consultantProposal.addExclusion', 'Add exclusion')}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button type="button" onClick={saveDraft} disabled={saving} className="inline-flex items-center gap-2 co-primary" data-track="ui.c62ffb2364.27">
                        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                        {tx('consultantProposal.saveDraft', 'Save draft')}
                      </button>
                      <button type="button" onClick={cancelEdit} className="inline-flex items-center gap-2 rounded-2xl border border-line-gray-700 px-4 py-2 text-sm font-semibold text-fg-gray transition hover:bg-surf-gray-800" data-track="ui.c62ffb2364.28">
                        {tx('consultantProposal.cancelEdit', 'Cancel')}
                      </button>
                    </div>
                  </div>
                </section>
              )}

              {editingId === null && !draft && (
                <button type="button" onClick={startNewDraft} className="inline-flex items-center gap-2 rounded-2xl bg-solid-orange px-4 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-orange-hover" data-track="ui.c62ffb2364.29">
                  {tx('consultantProposal.newVersion', 'Draft a new proposal version')}
                </button>
              )}

              <section>
                <h4 className="mb-3 text-sm font-semibold text-fg-white">{tx('consultantProposal.historyTitle', 'Version history')}</h4>
                {proposals.length ? (
                  <ul className="space-y-2">
                    {proposals.map((proposal) => (
                      <li key={proposal.id} className="rounded-xl border border-line-gray-800 bg-surf-gray-900/70 px-3 py-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button type="button" onClick={() => setExpandedId((prev) => (prev === proposal.id ? null : proposal.id))} className="text-left text-sm font-semibold text-fg-white" aria-expanded={expandedId === proposal.id} data-track="ui.c62ffb2364.35">
                            {tx('consultantProposal.versionLabel', 'Version {{version}}', { version: proposal.version })} • {proposal.title}
                          </button>
                          <span className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-fg-white">{proposal.is_free ? t('consultantProposal.freePrice') : centsToFriendly(proposal.price_cents, proposal.currency)}</span>
                            {statusBadge(proposal.status)}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-fg-gray-muted">
                          {tx('consultantProposal.versionMeta', '{{count}} deliverables', { count: (proposal.deliverables || []).length })}
                          {' • '}{new Date(proposal.created_at).toLocaleString()}
                          {proposal.decided_at ? ` • ${tx('consultantProposal.decidedOn', 'decided {{date}}', { date: new Date(proposal.decided_at).toLocaleDateString() })}` : ''}
                        </p>
                        {proposal.decision_reason && (
                          <p className="mt-1 text-xs leading-5 text-fg-gray-muted">{proposal.decision_reason}</p>
                        )}
                        {expandedId === proposal.id && (
                          <div className="mt-3 space-y-3 border-t border-line-gray-800 pt-3">
                            {proposal.scope_summary && (
                              <p className="whitespace-pre-wrap text-sm leading-6 text-fg-gray">{proposal.scope_summary}</p>
                            )}
                            {(proposal.deliverables || []).length > 0 && (
                              <div>
                                <h5 className="mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{tx('consultantProposal.deliverablesTitle', 'Deliverables')}</h5>
                                <ul className="list-disc space-y-1 pl-5 text-sm text-fg-gray">
                                  {(proposal.deliverables || []).map((item) => (
                                    <li key={item.id}>
                                      {item.title}
                                      {item.due_date ? ` • ${tx('consultantProposal.dueLabel', 'due {{date}}', { date: String(item.due_date).slice(0, 10) })}` : ''}
                                      {item.description ? <span className="block text-xs text-fg-gray-muted">{item.description}</span> : null}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {(proposal.exclusions || []).length > 0 && (
                              <div>
                                <h5 className="mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{tx('consultantProposal.exclusionsTitle', 'Scope exclusions')}</h5>
                                <ul className="list-disc space-y-1 pl-5 text-sm text-fg-gray">
                                  {(proposal.exclusions || []).map((item) => (
                                    <li key={item.id}>{item.exclusion_text}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {proposal.status === 'draft' && (
                              <div className="flex flex-wrap gap-2">
                                <button type="button" onClick={() => startEdit(proposal)} className="inline-flex items-center gap-2 rounded-2xl border border-line-gray-700 px-3 py-2 text-sm font-semibold text-fg-gray-strong transition hover:bg-surf-gray-800" data-track="ui.c62ffb2364.30">
                                  {tx('consultantProposal.editDraft', 'Edit draft')}
                                </button>
                                <button type="button" onClick={() => sendProposal(proposal.id)} disabled={sendingId === proposal.id} className="inline-flex items-center gap-2 rounded-2xl bg-solid-emerald px-3 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-emerald-hover disabled:opacity-85" data-track="ui.c62ffb2364.31">
                                  {sendingId === proposal.id ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                                  {tx('consultantProposal.send', 'Send to client')}
                                </button>
                              </div>
                            )}
                            {proposal.status === 'sent' && (
                              <div className="flex flex-wrap gap-2">
                                {confirmingWithdrawId === proposal.id ? (
                                  <>
                                    <button type="button" onClick={() => withdrawProposal(proposal.id)} disabled={withdrawingId === proposal.id} className="inline-flex items-center gap-2 rounded-2xl bg-solid-red px-3 py-2 text-sm font-semibold text-on-solid transition hover:bg-solid-red-hover disabled:opacity-85" data-track="ui.c62ffb2364.32">
                                      {withdrawingId === proposal.id ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                                      {tx('consultantProposal.confirmWithdraw', 'Withdraw this proposal')}
                                    </button>
                                    <button type="button" onClick={() => setConfirmingWithdrawId(null)} className="inline-flex items-center gap-2 rounded-2xl border border-line-gray-700 px-3 py-2 text-sm font-semibold text-fg-gray transition hover:bg-surf-gray-800" data-track="ui.c62ffb2364.33">
                                      {tx('consultantProposal.keepProposal', 'Keep it sent')}
                                    </button>
                                  </>
                                ) : (
                                  <button type="button" onClick={() => setConfirmingWithdrawId(proposal.id)} className="inline-flex items-center gap-2 rounded-2xl border border-line-gray-700 px-3 py-2 text-sm font-semibold text-fg-gray transition hover:bg-surf-gray-800" data-track="ui.c62ffb2364.34">
                                    {tx('consultantProposal.withdraw', 'Withdraw')}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-fg-gray-muted">{tx('consultantProposal.historyEmpty', 'No proposals yet. Draft the first version to put the engagement in writing.')}</p>
                )}
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// Group 10 Slice E (526-530): start the engagement from an engaged
// referral. The approved proposal seeds the milestone board; a second
// start 409s with session_exists and the card shows the started state.
function EngagementStart({ referral, tx, onProposalChanged }) {
  const current=useRequestScope(), actionLock=useRef(false);
  const [starting, setStarting] = useState(false);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState('');
  if (referral.consultant_assignment_status !== 'engaged') return null;
  const start = async () => {
    if(!current()||actionLock.current)return;
    actionLock.current=true;
    try {
      setStarting(true);
      setError('');
      await deliverablesApi.startEngagement(referral.id);
      setStarted(true);
      if (onProposalChanged) await onProposalChanged();
    } catch (err) {
      if (err.response?.data?.code === 'session_exists') {
        setStarted(true);
      } else {
        setError(err.response?.data?.error || tx('consultantDeliverable.startError', 'Could not start the engagement.'));
      }
    } finally {
      actionLock.current=false;
      if(current())setStarting(false);
    }
  };
  return (
    <div className="mt-5 rounded-2xl border border-line-gray-800 bg-surf-hex-111318 p-4">
      <h4 className="text-sm font-semibold text-fg-white">{tx('consultantDeliverable.startTitle', 'Start the engagement')}</h4>
      <p className="mt-1 text-xs leading-5 text-fg-gray-muted">
        {tx('consultantDeliverable.startDescription', 'Creates the working session and seeds the milestone board from the approved proposal.')}
      </p>
      {error && <p role="alert" className="mt-2 text-xs text-fg-red">{error}</p>}
      {started ? (
        <p className="mt-3 text-sm font-semibold text-fg-emerald">{tx('consultantDeliverable.started', 'Engagement started. The milestones are on your board below.')}</p>
      ) : (
        <button
          type="button"
          onClick={start}
          disabled={starting}
          className="mt-3 inline-flex items-center gap-2 rounded-2xl bg-solid-emerald px-4 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-emerald-hover disabled:opacity-85"
          data-track="ui.c62ffb2364.36"
        >
          {starting
            ? tx('consultantDeliverable.starting', 'Starting…')
            : tx('consultantDeliverable.startButton', 'Start engagement')}
        </button>
      )}
    </div>
  );
}

function tLocalFollowUp(tx){
  return tx('consultingWorkspace.followUpTimezone','Follow-up ({{zone}})',{zone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC'});
}
function toLocalDateTime(value){
  if(!value)return '';
  const d=new Date(value);
  if(!Number.isFinite(d.getTime()))return '';
  const pad=n=>String(n).padStart(2,'0');
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function ReferralCard({ referral, onSave, savingId, payingAllowed, tx, userId, onProposalChanged, transitions }) {
  const [draft, setDraft] = useState({
    consultant_assignment_status: referral.consultant_assignment_status || 'assigned',
    consultant_status_notes: referral.consultant_status_notes || '',
    consultant_follow_up_at: toLocalDateTime(referral.consultant_follow_up_at),
  });
  // Group 10 Slice B (514, D-106): declining is a deliberate refusal, so
  // the button asks once more before it fires.
  const [confirmingDecline, setConfirmingDecline] = useState(false);

  useEffect(() => {
    setDraft({
      consultant_assignment_status: referral.consultant_assignment_status || 'assigned',
      consultant_status_notes: referral.consultant_status_notes || '',
      consultant_follow_up_at: toLocalDateTime(referral.consultant_follow_up_at),
    });
  }, [referral]);

  const blockPayingStatus = (status) => !payingAllowed && PAYING_STATUSES.has(status);
  const currentStatus = referral.consultant_assignment_status || 'assigned';
  const transitionMap = transitions || REFERRAL_TRANSITIONS_FALLBACK;
  const allowedStatuses = new Set([
    currentStatus,
    ...(transitionMap[currentStatus] || []),
    ...(currentStatus === 'paused' && referral.paused_from_status ? [referral.paused_from_status] : []),
  ]);
  // Declining has its own confirm button below, so it stays out of the
  // status select even though the server allows it from assigned.
  allowedStatuses.delete('declined');

  return (
    <article className="co-card p-5">
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-line-orange-500/65 bg-orange-500/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-orange-strong">
              {referral.package_selected || 'launch'}
            </span>
            <span className="rounded-full border border-line-gray-700 bg-surf-gray-900/70 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
              {referral.operating_country || '-'} / {referral.operating_state || '-'}
            </span>
            <span className="rounded-full border border-line-emerald-500/60 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-emerald">
              {tx('consultantContractorDashboard.referral.yourShare', 'Your share')} {centsToCurrency(referral.estimated_consultant_share_cents)}
            </span>
          </div>
          <h3 className="text-xl font-semibold text-fg-white">
            {referral.business_name || `${referral.first_name} ${referral.last_name}`}
          </h3>
          <p className="mt-2 text-sm leading-6 text-fg-gray-muted">{referral.skill_description}</p>
          <p className="mt-2 text-sm text-fg-gray-muted">
            {referral.email} {referral.phone ? `• ${referral.phone}` : ''}
          </p>
          <p className="mt-1 text-sm text-fg-gray-muted">
            Target market: {referral.target_market || 'Not provided'}
          </p>
        </div>

        <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-900/75 px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">OxSteed cut</p>
          <p className="mt-1 text-lg font-semibold text-fg-white">
            {referral.assigned_oxsteed_cut_bps==null?'—':(Number(referral.assigned_oxsteed_cut_bps)/100).toFixed(2)+'%'}
          </p>
            <p className="mt-1 text-xs text-fg-gray-muted">
              {tx('consultantContractorDashboard.referral.retainedByPlatform', '{{amount}} retained by platform', {
                amount: centsToCurrency(referral.estimated_oxsteed_share_cents),
              })}
            </p>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <div>
          <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
            {tx('consultantContractorDashboard.referral.statusLabel', 'Referral status')}
          </label>
          <select aria-label={tx('consultantContractorDashboard.referral.statusLabel','Referral status')}
            value={draft.consultant_assignment_status}
            onChange={(event) => setDraft((prev) => ({ ...prev, consultant_assignment_status: event.target.value }))}
            className="co-input w-full"
          >
            {STATUS_OPTIONS.filter(([optionValue]) => allowedStatuses.has(optionValue)).map(([optionValue, optionLabelKey, optionLabelFallback]) => (
              <option key={optionValue} value={optionValue} disabled={blockPayingStatus(optionValue)}>
                {tx(optionLabelKey, optionLabelFallback)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
            {tLocalFollowUp(tx)}
          </label>
          <input
            type="datetime-local" aria-label={tLocalFollowUp(tx)}
            value={draft.consultant_follow_up_at}
            onChange={(event) => setDraft((prev) => ({ ...prev, consultant_follow_up_at: event.target.value }))}
            className="co-input w-full"
          />
        </div>

        <div className="flex items-end">
          <button
            onClick={() => onSave(referral.id, draft)}
            disabled={savingId != null || blockPayingStatus(draft.consultant_assignment_status)}
            className="inline-flex w-full items-center justify-center gap-2 co-primary" data-track="ui.c62ffb2364.1"
          >
            {savingId === referral.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            {savingId === referral.id ? tx('consultantContractorDashboard.actions.saving', 'Saving') : tx('consultantContractorDashboard.referral.saveUpdate', 'Save update')}
          </button>
        </div>
      </div>

      <div className="mt-3">
        <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">
          {tx('consultantContractorDashboard.referral.notesLabel', 'Notes for this referral')}
        </label>
        <textarea aria-label={tx('consultantContractorDashboard.referral.notesLabel','Notes for this referral')}
          value={draft.consultant_status_notes}
          onChange={(event) => setDraft((prev) => ({ ...prev, consultant_status_notes: event.target.value }))}
          className="min-h-[110px] w-full rounded-2xl border border-line-gray-700 bg-surf-gray-900 px-3 py-3 text-sm text-fg-white outline-none transition focus:border-line-orange-500"
          placeholder={tx('consultantContractorDashboard.referral.notesPlaceholder', 'Capture discovery notes, local market context, next steps, and anything OxSteed should know.')}
        />
      </div>

      <div className="mt-3 text-xs text-fg-gray-muted">
        {tx('consultantContractorDashboard.referral.targetMarketLabel', 'Target market')}: {referral.target_market || tx('consultantContractorDashboard.referral.targetMarketMissing', 'Not provided')}<br />
      </div>

      {/* Group 10 Slice B (514, D-106): accept moves the referral to
          intro_pending; decline is only offered while it is unaccepted. */}
      {referral.consultant_assignment_status === 'assigned' && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onSave(referral.id, { ...draft, consultant_assignment_status: 'intro_pending' })}
            disabled={savingId != null}
            className="inline-flex items-center gap-2 rounded-2xl bg-solid-emerald px-4 py-2.5 text-sm font-semibold text-on-solid transition hover:bg-solid-emerald-hover disabled:opacity-85" data-track="ui.c62ffb2364.19"
          >
            <CheckCircle2 className="h-4 w-4" />
            {tx('consultantContractorDashboard.referral.acceptButton', 'Accept referral')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (confirmingDecline) {
                setConfirmingDecline(false);
                onSave(referral.id, { ...draft, consultant_assignment_status: 'declined' });
              } else {
                setConfirmingDecline(true);
              }
            }}
            disabled={savingId != null}
            className="inline-flex items-center gap-2 rounded-2xl border border-line-red-500/75 bg-red-500/10 px-4 py-2.5 text-sm font-semibold text-fg-red-strong transition hover:bg-red-500/20 disabled:opacity-85" data-track="ui.c62ffb2364.20"
          >
            {confirmingDecline
              ? tx('consultantContractorDashboard.referral.confirmDeclineButton', 'Click again to decline')
              : tx('consultantContractorDashboard.referral.declineButton', 'Decline referral')}
          </button>
          {confirmingDecline && (
            <button
              type="button"
              onClick={() => setConfirmingDecline(false)}
              className="inline-flex items-center gap-2 rounded-2xl border border-line-gray-700 px-4 py-2.5 text-sm font-semibold text-fg-gray transition hover:bg-surf-gray-800" data-track="ui.c62ffb2364.21"
            >
              {tx('consultantContractorDashboard.referral.cancelDeclineButton', 'Keep referral')}
            </button>
          )}
        </div>
      )}

      <ReferralAttachments referral={referral} userId={userId} tx={tx} />
      <ReferralScreening referralId={referral.id} tx={tx} />
      <ReferralProposal referralId={referral.id} tx={tx} onProposalChanged={onProposalChanged} />
      <EngagementStart referral={referral} tx={tx} onProposalChanged={onProposalChanged} />
    </article>
  );
}

export default function ConsultantContractorDashboard() {
  const { user } = useAuth();
  return <ContractorWorkspace key={JSON.stringify([user?.id,user?.role,currentAuthEpoch()])} user={user}/>;
}
function ContractorWorkspace({user}) {
  const { t } = useTranslation();
  const tx = (key, fallback, options) => t(key, { defaultValue: fallback, ...options });
  const [loading, setLoading] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [savingReferralId, setSavingReferralId] = useState(null);
  const [error, setError] = useState('');
  const [dashboard, setDashboard] = useState(null);
  const [loadError,setLoadError]=useState('');
  const current=useRequestScope(), readSequence=useRef(0), mutation=useRef(false);
  const [profileForm, setProfileForm] = useState({
    headline: '',
    bio: '',
    home_country: '',
    home_region: '',
    home_city: '',
    coverage_countries: '',
    coverage_regions: '',
    languages: '',
    specialties: '',
    years_experience: '',
    default_oxsteed_cut_bps: '2000',
    minimum_package_price_cents: '0',
    minimum_package_price_currency: 'USD',
    active_referral_limit: '12',
    accepts_new_referrals: true,
    accepts_virtual_consulting: true,
    is_active: true,
    timezone: '',
    default_meeting_link: '',
  });

  async function loadDashboard() {
    if(!user?.id||!current())return;
    const ticket=++readSequence.current;
    try {
      setLoading(true);
      setLoadError('');
      const { data } = await api.get('/consulting/contractor/dashboard');
      if(!current()||ticket!==readSequence.current)return;
      if(!data?.profile||!Array.isArray(data.referrals)||!Array.isArray(data.payouts)||!Array.isArray(data.sessionPayouts))throw new Error('Invalid dashboard response');
      if(data.profile.user_id!=null&&String(data.profile.user_id)!==String(user.id))throw new Error('Dashboard scope mismatch');
      setDashboard(data);
      const profile = data.profile || {};
      setProfileForm({
        headline: profile.headline || '',
        bio: profile.bio || '',
        home_country: profile.home_country || '',
        home_region: profile.home_region || '',
        home_city: profile.home_city || '',
        coverage_countries: arrayToText(profile.coverage_countries),
        coverage_regions: arrayToText(profile.coverage_regions),
        languages: arrayToText(profile.languages),
        specialties: arrayToText(profile.specialties),
        years_experience: profile.years_experience ?? '',
        default_oxsteed_cut_bps: String(profile.default_oxsteed_cut_bps ?? 2000),
        minimum_package_price_cents: String(profile.minimum_package_price_cents ?? 0),
        minimum_package_price_currency: profile.minimum_package_price_currency || data.pricingSummary?.minimum_package_price_currency || 'USD',
        active_referral_limit: String(profile.active_referral_limit ?? 12),
        accepts_new_referrals: profile.accepts_new_referrals !== false,
        accepts_virtual_consulting: profile.accepts_virtual_consulting !== false,
        is_active: profile.is_active !== false,
        timezone: profile.timezone || '',
        default_meeting_link: profile.default_meeting_link || '',
      });
    } catch (err) {
      if(current()&&ticket===readSequence.current){setDashboard(null);setLoadError(tx('consultantContractorDashboard.errors.load', 'Failed to load consultant dashboard.'));}
    } finally {
      if(current()&&ticket===readSequence.current)setLoading(false);
    }
  }

  useEffect(() => {
    if(user?.id)loadDashboard();
    return ()=>{readSequence.current++;};
  }, [user?.id]);

  async function saveProfile() {
    if(!current()||loading||!dashboard||mutation.current)return;
    mutation.current=true;
    try {
      setSavingProfile(true);
      setError('');
      await api.put('/consulting/contractor/profile', profileForm);
      if(current())await loadDashboard();
    } catch (err) {
      if(current())setError(err.response?.data?.error || tx('consultantContractorDashboard.errors.saveProfile', 'Failed to save profile.'));
    } finally {
      mutation.current=false;
      if(current())setSavingProfile(false);
    }
  }

  async function saveReferral(referralId, draft) {
    if(!current()||loading||mutation.current||!dashboard?.referrals.some(r=>r.id===referralId))return;
    const referral=dashboard.referrals.find(r=>r.id===referralId);
    let followUp=draft.consultant_follow_up_at||null;
    if(followUp) {
      if(followUp===toLocalDateTime(referral.consultant_follow_up_at))followUp=referral.consultant_follow_up_at;
      else {
        const date=new Date(followUp);
        if(!Number.isFinite(date.getTime())||toLocalDateTime(date)!==followUp){setError(t('consultingWorkspace.invalidFollowUp'));return;}
        followUp=date.toISOString();
      }
    }
    mutation.current=true;
    try {
      setSavingReferralId(referralId);
      setError('');
      await api.patch(`/consulting/contractor/referrals/${referralId}`, {
        ...draft,
        consultant_follow_up_at:followUp,
        mark_contacted: ['intro_sent', 'discovery_scheduled', 'proposal_sent', 'engaged', 'won', 'completed'].includes(draft.consultant_assignment_status),
      });
      if(current())await loadDashboard();
    } catch (err) {
      if(!current())return;
      if (err.response?.data?.code === 'access_required') {
        const canApply = err.response.data.canApply === true;
        setDashboard((current) => ({
          ...current,
          payingReferralAccess: { allowed: false, canApply },
        }));
      } else {
        setError(err.response?.data?.error || tx('consultantContractorDashboard.errors.saveReferral', 'Failed to update referral.'));
      }
    } finally {
      mutation.current=false;
      if(current())setSavingReferralId(null);
    }
  }

  const summary = dashboard?.summary || {};
  const referrals = dashboard?.referrals || [];
  const payouts = dashboard?.payouts || [];
  const paidPayoutsLabel = useMemo(()=>paidBreakdown(payouts,'amount_cents'),[payouts]);
  // Session payouts settle manually; returned records may contain multiple
  // currencies. Never mix minor units or invent a missing currency.
  const sessionPayouts = dashboard?.sessionPayouts || [];
  const settledSessionPayoutsLabel=useMemo(()=>paidBreakdown(sessionPayouts,'consultant_share_cents'),[sessionPayouts]);
  const payingReferralAccess = dashboard?.payingReferralAccess;
  const profile = dashboard?.profile || {};
  const hasCoverage = (profile.coverage_countries || []).length > 0;
  const READINESS_LABELS = {
    profile_complete: 'consultantContractorDashboard.readiness.items.profileComplete',
    specialties_declared: 'consultantContractorDashboard.readiness.items.specialtiesDeclared',
    availability_set: 'consultantContractorDashboard.readiness.items.availabilitySet',
    pricing_set: 'consultantContractorDashboard.readiness.items.pricingSet',
    profile_approved: 'consultantContractorDashboard.readiness.items.profileApproved',
  };

  const referralPipelineCount = useMemo(
    () => referrals.filter((referral) => !['unassigned','lost', 'completed','declined'].includes(referral.consultant_assignment_status)).length,
    [referrals]
  );

  return (
    <PageShell>
      <PageMeta
        title={tx('consultantContractorDashboard.page.title', 'Consultant Contractor Dashboard')}
        description={tx(
          'consultantContractorDashboard.page.description',
          'Manage local OxSteed business-launch referrals, coverage markets, and negotiated referral economics.'
        )}
        url={`${window.location.origin}/consulting/contractor-dashboard`}
      />

      <div className="consulting-experience co-contractor min-h-screen">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
          <AccountDashboardIntro />
          {dashboard && !payingReferralAccess && (
            <div className="mb-4">
              <PlatformApprovalBanner mode="consultant" />
            </div>
          )}
          <section className="co-card co-header p-5 lg:p-8">
            <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
              <div className="max-w-3xl">
                <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-line-orange-500/60 bg-orange-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.22em] text-fg-orange-strong">
                  <Sparkles className="h-3.5 w-3.5" />
                  {tx('consultantContractorDashboard.page.workspaceBadge', 'Consultant contractor workspace')}
                </div>
                <h1 className="text-3xl font-semibold tracking-tight text-fg-white lg:text-4xl">
                  {tx('consultantContractorDashboard.page.heading', 'Local referrals, payout split, and market coverage in one place.')}
                </h1>
                <p className="mt-4 text-sm leading-7 text-fg-gray lg:text-base">
                  {tx('consultantContractorDashboard.page.subheading', 'Use this dashboard to operate as an independent OxSteed consultant. You can define your market coverage, manage Dominican Republic or other country referrals, track the negotiated OxSteed cut, and move each lead from introduction to engagement.')}
                </p>
              </div>

              <div className="rounded-[28px] border border-veil/10 bg-black/20 px-5 py-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{tx('consultantContractorDashboard.page.signedInAs', 'Signed in as')}</p>
                <p className="mt-2 text-lg font-semibold text-fg-white">{user?.first_name} {user?.last_name}</p>
                <p className="mt-1 text-sm text-fg-gray-muted">{user?.email}</p>
              </div>
            </div>
          </section>

          {error ? (
            <div className="mt-5 rounded-[24px] border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red-strong">
              {error}
            </div>
          ) : null}

          {!dashboard ? <div className="co-state mt-6" role={loadError?'alert':'status'}>
            {loadError || t('common.loading')}
            {loadError && <button type="button" className="co-secondary" onClick={loadDashboard} data-track="ui.c62ffb2364.42">{t('common.retry')}</button>}
          </div> : <>
          <nav aria-label={t('consultingWorkspace.workspaceNavigation')} className="co-dashboard-links mt-5">
            <a href="#co-profile" className="co-secondary" data-track="ui.c62ffb2364.43">{t('consultantContractorDashboard.coverageProfile.label')}</a>
            <a href="#co-referrals" className="co-secondary" data-track="ui.c62ffb2364.44">{t('consultantContractorDashboard.pipeline.label')}</a>
            <a href="#co-sessions" className="co-secondary" data-track="ui.c62ffb2364.45">{t('consultantContractorDashboard.sessions.label')}</a>
            <a href="#co-engagements" className="co-secondary" data-track="ui.c62ffb2364.46">{t('consultantContractorDashboard.engagements.label')}</a>
            <a href="#co-portfolio" className="co-secondary" data-track="ui.c62ffb2364.47">{t('consultantContractorDashboard.portfolio.label')}</a>
            <a href="#co-payouts" className="co-secondary" data-track="ui.c62ffb2364.48">{t('consultantContractorDashboard.payouts.label')}</a>
          </nav>
          <section className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <DashboardCard
              icon={Briefcase}
              label={tx('consultantContractorDashboard.summary.activeReferrals', 'Active referrals')}
              value={loading ? '...' : compactNumber(summary.active_referrals)}
              hint={tx('consultantContractorDashboard.summary.activeReferralsHint', 'Leads still moving through your local consulting pipeline.')}
            />
            <DashboardCard
              icon={Wallet}
              label={tx('consultantContractorDashboard.summary.pipelineValue', 'Your pipeline value')}
              value={loading ? '...' : centsToCurrency(summary.consultant_pipeline_cents)}
              hint={tx('consultantContractorDashboard.summary.pipelineValueHint', 'Estimated contractor-side value from assigned and open referrals.')}
              tone="text-fg-emerald"
            />
            <DashboardCard
              icon={ArrowUpRight}
              label={tx('consultantContractorDashboard.summary.generated', 'OxSteed generated')}
              value={loading ? '...' : centsToCurrency(summary.oxsteed_generated_cents)}
              hint={tx('consultantContractorDashboard.summary.generatedHint', 'Estimated platform-side share being created from your referral activity.')}
              tone="text-fg-orange"
            />
            <DashboardCard
              icon={Globe2}
              label={tx('consultantContractorDashboard.summary.coveredCountries', 'Covered countries')}
              value={loading ? '...' : compactNumber((profile.coverage_countries || []).length)}
              hint={tx('consultantContractorDashboard.summary.coveredCountriesHint', 'Markets where you are currently available for local or virtual referrals.')}
            />
          </section>

          {/* Group 10 item 505: engagement readiness checklist, computed
              server-side. Item 504: the approval state is shown here too. */}
          {dashboard?.readiness && (
            <section className="mt-6 co-card p-5 lg:p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{t('consultantContractorDashboard.readiness.label')}</p>
                  <h2 className="text-2xl font-semibold text-fg-white">{t('consultantContractorDashboard.readiness.title')}</h2>
                </div>
                <span className={`rounded-full border px-3 py-1.5 text-xs font-semibold uppercase tracking-[0.18em] ${dashboard.readiness.ready ? 'border-line-emerald-500/60 bg-emerald-500/10 text-fg-emerald' : 'border-line-amber-500/60 bg-amber-500/10 text-fg-amber-strong'}`}>
                  {dashboard.readiness.ready ? t('consultantContractorDashboard.readiness.ready') : t('consultantContractorDashboard.readiness.notReady')}
                </span>
              </div>
              {profile.approval_status === 'pending' && (
                <p role="status" className="mb-4 rounded-2xl border border-line-amber-500/60 bg-amber-500/10 px-4 py-3 text-sm text-fg-amber-strong">
                  {t('consultantContractorDashboard.readiness.pendingApproval')}
                </p>
              )}
              {profile.approval_status === 'declined' && (
                <p role="status" className="mb-4 rounded-2xl border border-line-red-500/65 bg-red-500/10 px-4 py-3 text-sm text-fg-red-strong">
                  {t('consultantContractorDashboard.readiness.declined', { note: profile.approval_note || '' })}{' '}
                  {t('consultantContractorDashboard.readiness.declinedReapply')}
                </p>
              )}
              <ul className="grid gap-2 md:grid-cols-2">
                {dashboard.readiness.items.map((item) => (
                  <li key={item.key} className="flex items-center gap-3 rounded-2xl border border-line-gray-800 bg-surf-hex-111318 px-4 py-3 text-sm text-fg-white">
                    {item.met
                      ? <CheckCircle2 className="h-5 w-5 shrink-0 text-fg-emerald-muted" />
                      : <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-line-gray-600 text-xs text-fg-gray-muted">•</span>}
                    <span>{t(READINESS_LABELS[item.key] || 'consultantContractorDashboard.readiness.items.profileComplete')}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-fg-gray-muted">{t('consultantContractorDashboard.readiness.hint')}</p>
            </section>
          )}

          <div className="mt-6 grid gap-5 xl:grid-cols-[1.05fr_1.35fr]">
            <section id="co-profile" className="co-card p-5 lg:p-6">
              <div className="mb-5 flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line-gray-800 bg-surf-gray-900/80">
                  <MapPinned className="h-5 w-5 text-fg-gray" />
                </div>
                <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{tx('consultantContractorDashboard.coverageProfile.label', 'Coverage Profile')}</p>
                <h2 className="text-2xl font-semibold text-fg-white">{tx('consultantContractorDashboard.coverageProfile.title', 'Where you can serve')}</h2>
              </div>
              </div>

              {!hasCoverage ? (
                <div className="mb-4 rounded-2xl border border-line-amber-500/60 bg-amber-500/10 px-4 py-3 text-sm text-fg-amber-strong">
                  {tx('consultantContractorDashboard.coverageProfile.noCoverage', 'Add your country and region coverage so OxSteed can route local business-launch referrals to you.')}
                </div>
              ) : null}

              <div className="grid gap-3">
                {PROFILE_FIELDS.map(([labelFallback, key, labelKey, placeholderKey]) => (
                  <div key={key}>
                    <label htmlFor={`co-profile-${key}`} className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{tx(labelKey, labelFallback)}</label>
                    {key === 'bio' ? (
                      <textarea
                        id={`co-profile-${key}`} value={profileForm[key]}
                        onChange={(event) => setProfileForm((prev) => ({ ...prev, [key]: event.target.value }))}
                        placeholder={tx(placeholderKey, '')}
                        className="co-input min-h-[120px] w-full"
                      />
                    ) : (
                      <input
                        id={`co-profile-${key}`} value={profileForm[key]}
                        onChange={(event) => setProfileForm((prev) => ({ ...prev, [key]: event.target.value }))}
                        placeholder={tx(placeholderKey, '')}
                        className="co-input w-full"
                      />
                    )}
                  </div>
                ))}
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {PROFILE_NUMERIC_FIELDS.map(([labelFallback, key, labelKey]) => (
                  <div key={key}>
                    <label htmlFor={`co-profile-${key}`} className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{tx(labelKey, labelFallback)}</label>
                    <input
                      type="number"
                      min="0"
                      id={`co-profile-${key}`} value={profileForm[key]}
                      onChange={(event) => setProfileForm((prev) => ({ ...prev, [key]: event.target.value }))}
                      className="co-input w-full"
                    />
                  </div>
                ))}
              </div>
              <div className="mt-4">
                <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-fg-gray-muted" htmlFor="minimum-package-currency">{t('consultantContractorDashboard.pricing.currencyLabel')}</label>
                <select
                  id="minimum-package-currency"
                  value={profileForm.minimum_package_price_currency}
                  onChange={(event) => setProfileForm((prev) => ({ ...prev, minimum_package_price_currency: event.target.value }))}
                  className="co-input w-full"
                >
                  {(dashboard?.pricingSummary?.supported_currencies || DEFAULT_CREDIT_CURRENCIES).map((code) => (
                    <option key={code} value={code}>{code}</option>
                  ))}
                </select>
                <p className="mt-2 text-xs text-fg-gray-muted">{t('consultantContractorDashboard.pricing.currencyHint')}</p>
              </div>
              {/* G10-8 (D-938, D-963): saving a cut below the floor sends
                  an approval request instead of changing the cut. */}
              {dashboard?.pricingSummary?.cut_floor_bps != null && (
                <p className="mt-2 text-xs text-fg-gray-muted">{t('consultantContractorDashboard.pricing.cutFloorHint', { percent: ((dashboard.pricingSummary.cut_floor_bps || 0) / 100).toFixed(2) })}</p>
              )}

              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                {PROFILE_TOGGLES.map(([labelFallback, key, labelKey]) => (
                  <label key={key} className="flex items-center justify-between rounded-2xl border border-line-gray-800 bg-surf-hex-111318 px-4 py-3 text-sm text-fg-white">
                    <span>{tx(labelKey, labelFallback)}</span>
                    <input
                      type="checkbox"
                      checked={profileForm[key]}
                      onChange={(event) => setProfileForm((prev) => ({ ...prev, [key]: event.target.checked }))}
                      className="h-4 w-4 accent-orange-500" data-track="ui.c62ffb2364.2"
                    />
                  </label>
                ))}
              </div>

              <div className="mt-5 flex flex-wrap gap-3">
                <button
                  onClick={saveProfile}
                  disabled={savingProfile||loading||savingReferralId!=null}
                  className="inline-flex items-center gap-2 co-primary" data-track="ui.c62ffb2364.3"
                >
                  {savingProfile ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                  {savingProfile ? tx('consultantContractorDashboard.actions.savingProfile', 'Saving profile') : tx('consultantContractorDashboard.actions.saveProfile', 'Save profile')}
                </button>
                <a
                  href="/consultant-availability"
                  className="inline-flex items-center gap-2 rounded-2xl border border-line-gray-700 bg-surf-gray-900 px-4 py-2.5 text-sm font-semibold text-fg-gray-strong transition hover:border-gray-500 hover:text-fg-white" data-track="ui.c62ffb2364.4"
                >
                  <CalendarClock className="h-4 w-4" />
                  {tx('consultantContractorDashboard.actions.manageAvailability', 'Manage availability')}
                </a>
              </div>

              {/* Group 10 item 510: the consultant's own pricing summary. */}
              {dashboard?.pricingSummary && (
                <div className="mt-5 rounded-2xl border border-line-gray-800 bg-surf-hex-111318 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('consultantContractorDashboard.pricing.label')}</p>
                  <p className="mt-2 text-sm text-fg-gray-strong">{t('consultantContractorDashboard.pricing.minimum', { amount: centsToFriendly(dashboard.pricingSummary.minimum_package_price_cents, dashboard.pricingSummary.currency) })}</p>
                  {dashboard.pricingSummary.minimum_currency_notice && (
                    <p role="status" className="mt-2 rounded-2xl border border-line-amber-500/60 bg-amber-500/10 px-4 py-3 text-sm text-fg-amber-strong">
                      {t('consultantContractorDashboard.pricing.currencyNotice')}
                    </p>
                  )}
                  {/* G10-8 residual (item 13, D-1417): the price floor and
                      referral cap the profile save clamps to. */}
                  {dashboard.pricingSummary.min_package_price_floor_cents != null && (
                    <p className="mt-1 text-sm text-fg-gray-muted">{t('consultantContractorDashboard.pricing.minPackageFloor', { amount: centsToFriendly(dashboard.pricingSummary.min_package_price_floor_cents, dashboard.pricingSummary.min_package_price_floor_currency || 'USD') })}</p>
                  )}
                  <p className="mt-1 text-sm text-fg-gray-muted">{t('consultantContractorDashboard.pricing.cut', { percent: ((dashboard.pricingSummary.default_oxsteed_cut_bps || 0) / 100).toFixed(2) })}</p>
                  {/* G10-8 (D-938, D-963): the cut floor, the effective cut
                      on new referrals, and any pending below-floor request. */}
                  {dashboard.pricingSummary.cut_floor_bps != null && (
                    <p className="mt-1 text-sm text-fg-gray-muted">{t('consultantContractorDashboard.pricing.cutFloor', { percent: ((dashboard.pricingSummary.cut_floor_bps || 0) / 100).toFixed(2) })}</p>
                  )}
                  {dashboard.pricingSummary.effective_cut_bps != null
                    && Number(dashboard.pricingSummary.effective_cut_bps) !== Number(dashboard.pricingSummary.default_oxsteed_cut_bps || 0) && (
                    <p className="mt-1 text-sm text-fg-yellow-muted">{t('consultantContractorDashboard.pricing.cutEffective', { percent: ((dashboard.pricingSummary.effective_cut_bps || 0) / 100).toFixed(2) })}</p>
                  )}
                  {dashboard.pricingSummary.pending_cut_request && (
                    <p className="mt-1 text-sm text-fg-yellow-muted">{t('consultantContractorDashboard.pricing.cutPending', { percent: ((dashboard.pricingSummary.pending_cut_request.requested_cut_bps || 0) / 100).toFixed(2), currentPercent: ((dashboard.pricingSummary.default_oxsteed_cut_bps || 0) / 100).toFixed(2) })}</p>
                  )}
                  <p className="mt-1 text-sm text-fg-gray-muted">{t('consultantContractorDashboard.pricing.limit', { count: dashboard.pricingSummary.active_referral_limit })}</p>
                  {dashboard.pricingSummary.active_referral_limit_cap != null && (
                    <p className="mt-1 text-sm text-fg-gray-muted">{t('consultantContractorDashboard.pricing.referralLimitCap', { count: dashboard.pricingSummary.active_referral_limit_cap })}</p>
                  )}
                  {profile.approval_status === 'approved' && user?.id && (
                    <a href={`/consultants/${user.id}`} className="mt-3 inline-flex items-center gap-2 text-sm font-semibold text-fg-orange hover:text-fg-orange-strong" data-track="ui.c62ffb2364.11">
                      {t('consultantContractorDashboard.pricing.viewPublic')}
                    </a>
                  )}
                </div>
              )}
            </section>

            <section id="co-referrals" className="co-card p-5 lg:p-6">
              <div className="mb-5 flex items-center justify-between gap-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{tx('consultantContractorDashboard.pipeline.label', 'Referral Pipeline')}</p>
                  <h2 className="text-2xl font-semibold text-fg-white">{tx('consultantContractorDashboard.pipeline.title', 'Assigned local consulting leads')}</h2>
                </div>
                <div className="rounded-2xl border border-line-gray-800 bg-surf-gray-900/75 px-4 py-3 text-right">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{tx('consultantContractorDashboard.pipeline.openNow', 'Open now')}</p>
                  <p className="mt-1 text-xl font-semibold text-fg-white">{loading ? '...' : compactNumber(referralPipelineCount)}</p>
                </div>
              </div>

              {payingReferralAccess?.allowed === false && (
                <p role="status" className="mb-4 text-sm text-fg-orange-strong">
                  {t(payingReferralAccess.unavailable ? 'progressiveAccess.unavailable' : 'progressiveAccess.accessRequired', { ns: 'common' })}
                  {payingReferralAccess.canApply && (
                    <> <Link to="/settings/applications" className="underline" data-track="ui.access.consultant.apply">
                      {t('progressiveAccess.openApplications', { ns: 'common' })}
                    </Link></>
                  )}
                </p>
              )}
              {loading ? (
                <div className="rounded-2xl border border-dashed border-line-gray-700 bg-surf-hex-111318 px-4 py-10 text-center text-sm text-fg-gray-muted">
                  {tx('consultantContractorDashboard.pipeline.loading', 'Loading referrals…')}
                </div>
              ) : referrals.length ? (
                <div className="space-y-4">
                  {referrals.map((referral) => (
                    <ReferralCard
                      key={referral.id}
                      referral={referral}
                      onSave={saveReferral}
                      savingId={savingReferralId}
                      payingAllowed={payingReferralAccess?.allowed !== false}
                      tx={tx}
                      userId={user?.id}
                      onProposalChanged={loadDashboard}
                      transitions={dashboard?.referralTransitions}
                    />
                  ))}
                </div>
              ) : (
                <div className="rounded-[26px] border border-dashed border-line-gray-700 bg-surf-hex-111318 px-5 py-10 text-center">
                  <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-3xl border border-line-gray-800 bg-surf-gray-900/80">
                    <CheckCircle2 className="h-6 w-6 text-fg-gray-muted" />
                  </div>
                  <h3 className="text-lg font-semibold text-fg-white">{tx('consultantContractorDashboard.pipeline.emptyTitle', 'No assigned referrals yet')}</h3>
                  <p className="mt-2 text-sm leading-6 text-fg-gray-muted">
                    {tx('consultantContractorDashboard.pipeline.emptyDescription', 'Once OxSteed routes a business-launch lead to you, it will appear here with payout split, market context, and next-step tracking.')}
                  </p>
                </div>
              )}
            </section>
          </div>

          {/* Group 10 Slice C (518-520): the consultant's appointments:
              reschedule proposals, attendance, and cancellation. */}
          <section id="co-sessions" className="mt-5 co-card p-5 lg:p-6">
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line-gray-800 bg-surf-gray-900/80">
                <CalendarClock className="h-5 w-5 text-fg-gray" />
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{t('consultantContractorDashboard.sessions.label')}</p>
                <h2 className="text-2xl font-semibold text-fg-white">{t('consultantContractorDashboard.sessions.title')}</h2>
              </div>
            </div>
            <p className="mb-4 text-sm leading-6 text-fg-gray-muted">{t('consultantContractorDashboard.sessions.description')}</p>
            <ConsultantSessionsSection />
          </section>

          {/* Group 10 Slice E (526-530): the milestone board. Engagements
              started from approved proposals, with deliverable status,
              draft delivery, and document exchange. */}
          <section id="co-engagements" className="mt-5 co-card p-5 lg:p-6">
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line-gray-800 bg-surf-gray-900/80">
                <ClipboardList className="h-5 w-5 text-fg-gray" />
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{t('consultantContractorDashboard.engagements.label')}</p>
                <h2 className="text-2xl font-semibold text-fg-white">{t('consultantContractorDashboard.engagements.title')}</h2>
              </div>
            </div>
            <p className="mb-4 text-sm leading-6 text-fg-gray-muted">{t('consultantContractorDashboard.engagements.description')}</p>
            <ConsultantEngagementsSection />
          </section>

          {/* Group 10 Slice I (546-550): operate the practice. The
              inquiry pipeline report, availability utilization,
              outstanding deliverables view, permitted earnings report,
              and practice support intake. */}
          <section className="mt-5 co-card p-5 lg:p-6">
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line-gray-800 bg-surf-gray-900/80">
                <TrendingUp className="h-5 w-5 text-fg-gray" />
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{t('consultantPractice.label')}</p>
                <h2 className="text-2xl font-semibold text-fg-white">{t('consultantPractice.title')}</h2>
              </div>
            </div>
            <p className="mb-4 text-sm leading-6 text-fg-gray-muted">{t('consultantPractice.description')}</p>
            <ConsultantPracticeSection />
          </section>

          {/* Group 10 item 509: portfolio manager. */}
          <section id="co-portfolio" className="mt-5 co-card p-5 lg:p-6">
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line-gray-800 bg-surf-gray-900/80">
                <Briefcase className="h-5 w-5 text-fg-gray" />
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{t('consultantContractorDashboard.portfolio.label')}</p>
                <h2 className="text-2xl font-semibold text-fg-white">{t('consultantContractorDashboard.portfolio.title')}</h2>
              </div>
            </div>
            <p className="mb-4 text-sm leading-6 text-fg-gray-muted">{t('consultantContractorDashboard.portfolio.description')}</p>
            <PortfolioManager />
          </section>

          {/* G10-1: consultant payout status. Paid automatically in OxSteed
              Credit when an engagement completes; a payout that cannot move
              yet (rail off, legal clearance missing, or a failed attempt)
              stays visible here with its reason until it clears. */}
          <section id="co-payouts" className="mt-5 co-card p-5 lg:p-6">
            <div className="mb-5 flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{tx('consultantContractorDashboard.payouts.label', 'Payouts')}</p>
                <h2 className="text-2xl font-semibold text-fg-white">{tx('consultantContractorDashboard.payouts.title', 'Consulting payouts in OxSteed Credit')}</h2>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-fg-gray-muted">
                  {tx('consultantContractorDashboard.payouts.description', 'When an engagement completes, your share is paid automatically in OxSteed Credit. A payout that cannot move yet stays visible here with its reason until it clears.')}
                </p>
              </div>
              <div className="shrink-0 rounded-2xl border border-line-gray-800 bg-surf-gray-900/75 px-4 py-3 text-right">
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('consultingWorkspace.paidReturned')}</p>
                <p className="mt-1 text-xl font-semibold text-fg-white">{loading ? '...' : paidPayoutsLabel}</p>
              </div>
            </div>

            {loading ? (
              <div className="rounded-2xl border border-dashed border-line-gray-700 bg-surf-hex-111318 px-4 py-10 text-center text-sm text-fg-gray-muted">
                {tx('consultantContractorDashboard.payouts.loading', 'Loading payouts…')}
              </div>
            ) : payouts.length ? (
              <div className="space-y-3">
                {payouts.map((payout) => (
                  <div key={payout.id} className="co-card p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-fg-white">
                          {payout.business_name || payout.client_name || tx('consultantContractorDashboard.payouts.unknownEngagement', 'Business-launch engagement')}
                        </p>
                        <p className="mt-1 text-xs text-fg-gray-muted">
                          {payout.package_selected ? `${payout.package_selected} · ` : ''}
                          {payout.paid_at
                            ? new Date(payout.paid_at).toLocaleDateString()
                            : new Date(payout.created_at).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-base font-semibold text-fg-white">{payoutMoney(payout.amount_cents,payout.currency_code)}</p>
                        <span className={`mt-1 inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                          payout.status === 'paid'
                            ? 'border-line-green-500/65 bg-green-500/10 text-fg-green-strong'
                            : payout.status === 'parked'
                              ? 'border-line-amber-500/65 bg-amber-500/10 text-fg-amber-strong'
                              : payout.status === 'failed'
                                ? 'border-line-red-500/65 bg-red-500/10 text-fg-red-strong'
                                : 'border-line-gray-600 bg-surf-gray-800/80 text-fg-gray'
                        }`}>
                          {tx(...(PAYOUT_STATUS_LABELS[payout.status] || PAYOUT_STATUS_LABELS.pending))}
                        </span>
                      </div>
                    </div>
                    {(payout.status === 'parked' || payout.status === 'failed') && payout.reason_detail && (
                      <p className="mt-3 text-sm leading-6 text-fg-amber-strong/90">{payout.reason_detail}</p>
                    )}
                    {payout.status === 'pending' && (
                      <p className="mt-3 text-sm leading-6 text-fg-gray-muted">
                        {tx('consultantContractorDashboard.payouts.pendingNote', 'Payment is being processed.')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-[26px] border border-dashed border-line-gray-700 bg-surf-hex-111318 px-5 py-10 text-center">
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-3xl border border-line-gray-800 bg-surf-gray-900/80">
                  <Wallet className="h-6 w-6 text-fg-gray-muted" />
                </div>
                <h3 className="text-lg font-semibold text-fg-white">{t('consultingWorkspace.noPayoutRecords')}</h3>
                <p className="mt-2 text-sm leading-6 text-fg-gray-muted">
                  {tx('consultantContractorDashboard.payouts.emptyDescription', 'Completed engagements pay out here automatically in OxSteed Credit.')}
                </p>
              </div>
            )}          </section>

          {/* G10-1 manual settlement leg (D-1449): session payouts are
              settled manually by an admin after the session completes —
              nothing moves automatically, and a pending share is computed,
              not settled. Kept separate from the automatic Credit leg
              above so the two are never confused. */}
          <section id="co-session-payouts" className="mt-5 co-card p-5 lg:p-6">
            <div className="mb-5 flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{tx('consultantContractorDashboard.sessionPayouts.label', 'Session payouts')}</p>
                <h2 className="text-2xl font-semibold text-fg-white">{tx('consultantContractorDashboard.sessionPayouts.title', 'Session payouts, settled manually')}</h2>
                <p className="mt-2 max-w-3xl text-sm leading-6 text-fg-gray-muted">
                  {tx('consultantContractorDashboard.sessionPayouts.description', 'When a session completes, your share is recorded as a payable. An admin settles it manually after two admins approve it; nothing moves automatically. A pending share is computed, not settled.')}
                </p>
              </div>
              <div className="shrink-0 rounded-2xl border border-line-gray-800 bg-surf-gray-900/75 px-4 py-3 text-right">
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-fg-gray-muted">{t('consultingWorkspace.paidReturned')}</p>
                <p className="mt-1 text-xl font-semibold text-fg-white">{loading ? '...' : settledSessionPayoutsLabel}</p>
              </div>
            </div>

            {loading ? (
              <div className="rounded-2xl border border-dashed border-line-gray-700 bg-surf-hex-111318 px-4 py-10 text-center text-sm text-fg-gray-muted">
                {tx('consultantContractorDashboard.sessionPayouts.loading', 'Loading session payouts…')}
              </div>
            ) : sessionPayouts.length ? (
              <div className="space-y-3">
                {sessionPayouts.map((payout) => (
                  <div key={payout.id} className="co-card p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-fg-white">
                          {payout.client_name || payout.session_service_tier || tx('consultantContractorDashboard.sessionPayouts.unknownSession', 'Consulting session')}
                        </p>
                        <p className="mt-1 text-xs text-fg-gray-muted">
                          {payout.paid_at
                            ? new Date(payout.paid_at).toLocaleDateString()
                            : new Date(payout.created_at).toLocaleDateString()}
                          {payout.paid_method ? ` · ${payout.paid_method}` : ''}
                          {payout.paid_reference ? ` · ${payout.paid_reference}` : ''}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-base font-semibold text-fg-white">{payoutMoney(payout.consultant_share_cents, payout.currency_code)}</p>
                        <span className={`mt-1 inline-flex rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                          payout.status === 'paid'
                            ? 'border-line-green-500/65 bg-green-500/10 text-fg-green-strong'
                            : 'border-line-gray-600 bg-surf-gray-800/80 text-fg-gray'
                        }`}>
                          {tx(`consultantContractorDashboard.sessionPayouts.status.${payout.status === 'paid' ? 'paid' : 'pending'}`, payout.status === 'paid' ? 'Settled' : 'Awaiting settlement')}
                        </span>
                      </div>
                    </div>
                    {payout.status === 'pending' && (
                      <p className="mt-3 text-sm leading-6 text-fg-gray-muted">
                        {tx('consultantContractorDashboard.sessionPayouts.pendingNote', 'Your share is recorded and waiting for an admin to settle it manually.')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-[26px] border border-dashed border-line-gray-700 bg-surf-hex-111318 px-5 py-10 text-center">
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-3xl border border-line-gray-800 bg-surf-gray-900/80">
                  <Wallet className="h-6 w-6 text-fg-gray-muted" />
                </div>
                <h3 className="text-lg font-semibold text-fg-white">{t('consultingWorkspace.noPayoutRecords')}</h3>
                <p className="mt-2 text-sm leading-6 text-fg-gray-muted">
                  {tx('consultantContractorDashboard.sessionPayouts.emptyDescription', 'Completed sessions record your share here, and an admin settles it manually.')}
                </p>
              </div>
            )}
          </section>

          <section className="mt-5 co-card p-5 lg:p-6">
            <div className="mb-5 flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-line-gray-800 bg-surf-gray-900/80">
                <Building2 className="h-5 w-5 text-fg-gray" />
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-fg-gray-muted">{tx('consultantContractorDashboard.howItWorks.label', 'How this program works')}</p>
                <h2 className="text-2xl font-semibold text-fg-white">{tx('consultantContractorDashboard.howItWorks.title', 'OxSteed referral model')}</h2>
              </div>
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <div className="co-card p-4">
                <h3 className="text-sm font-semibold text-fg-white">{tx('consultantContractorDashboard.howItWorks.step1Title', '1. Local match')}</h3>
                <p className="mt-2 text-sm leading-6 text-fg-gray-muted">
                  {tx('consultantContractorDashboard.howItWorks.step1Body', 'Admins can match a helper or business-launch intake to consultants who cover that country, region, and language.')}
                </p>
              </div>
              <div className="co-card p-4">
                <h3 className="text-sm font-semibold text-fg-white">{tx('consultantContractorDashboard.howItWorks.step2Title', '2. Negotiated cut')}</h3>
                <p className="mt-2 text-sm leading-6 text-fg-gray-muted">
                  {tx('consultantContractorDashboard.howItWorks.step2Body', 'The agreed OxSteed referral cut is copied onto the lead at assignment time, so your share and the platform share stay locked for that referral.')}
                </p>
              </div>
              <div className="co-card p-4">
                <h3 className="text-sm font-semibold text-fg-white">{tx('consultantContractorDashboard.howItWorks.step3Title', '3. Pipeline execution')}</h3>
                <p className="mt-2 text-sm leading-6 text-fg-gray-muted">
                  {tx('consultantContractorDashboard.howItWorks.step3Body', 'Use your dashboard to move leads from intro to discovery, proposal, engagement, and completion while keeping OxSteed in the loop.')}
                </p>
              </div>
            </div>
          </section>

          <DashboardQuickLinks items={DASHBOARD_QUICK_LINKS.consultant} className="mt-6" />
          </>}
        </div>
      </div>
    </PageShell>
  );
}
