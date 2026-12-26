import '../../styles/FoodExperience.css';
import '../../styles/FoodFinanceExperience.css';
import './StatementFinanceExperience.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, ChevronDown, Download, FileText, Link2, LockKeyhole, RefreshCw } from 'lucide-react';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import PageMeta from '../../components/PageMeta';
import { listOxsteedCreditAccounts } from '../../api/oxsteedCredit';
import { listMyFoodRestaurantWallets } from '../../api/food';
import { listStatementEntries } from '../../api/statementInvestigation';
import {
  listArchive, getArchiveDocument, downloadArchiveDocument, getArchiveDownloadLink,
  listStatementScopes,
} from '../../api/creditStatements';
import { formatStatementMoney } from '../../lib/creditStatementFormat';
import { formatPeriodMonth } from '../../lib/statementFreshness';
import { STATEMENT_PRODUCTS, statementAccessiblePath, statementCorrectionNotice } from '../../lib/statementProducts';
import StatementExportPanel from './StatementExportPanel';
import StatementReport from '../../components/statements/StatementReport';
import CorrectionDiff from '../../components/statements/CorrectionDiff';
import './StatementArchivePage.css';

// Complete five-locale catalogs are authoritative; English defaults provide
// a readable fallback if an optional locale chunk cannot be loaded.
export const ARCHIVE_STRINGS = Object.freeze({
  entriesTitle: 'Transactions',
  showEntries: 'Show transactions',
  entriesLoading: 'Loading transactions…',
  entriesError: 'Transactions could not be loaded.',
  entriesEmpty: 'This statement has no transactions.',
  investigate: 'Review or report',
  moreEntries: 'Show more',
  title: 'Statement archive',
  description: 'Your issued monthly statements. Originals are immutable; download them again at any time.',
  back: 'Back to statement center',
  product: 'Product',
  oxsteedProduct: 'OxSteed Credit',
  restaurantProduct: 'Restaurant Credit',
  account: 'Account',
  allAccounts: 'All accounts',
  accountOption: '{{name}} · {{currency}}',
  currency: 'Currency',
  allCurrencies: 'All currencies',
  year: 'Year',
  allYears: 'All years',
  month: 'Month',
  allMonths: 'All months',
  refresh: 'Refresh',
  loading: 'Loading your statement archive…',
  loadError: 'The archive could not be loaded. Please try again.',
  retry: 'Try again',
  empty: 'No statements yet',
  emptyBody: 'Issued monthly statements will appear here. Closed calendar months create immutable documents.',
  // D-746: freshness banner copy. The month is the expected month (the one
  // that has not arrived yet), formatted with formatPeriodMonth.
  freshnessPending: 'The {{month}} statement is still being prepared.',
  freshnessStale: 'The {{month}} statement has not been issued yet.',
  // D-748: the gap banner names the missing months (at most three, then a
  // count); the filtered empty is a distinct, non-alarming message.
  missingMonths: 'No statement was issued for {{months}}.',
  missingMonthsMore: 'No statement was issued for {{months}} and {{count}} more months.',
  emptyFiltered: 'No statement matches these filters.',
  emptyFilteredBody: 'Try a different month, account, or currency. Statements for other periods are still in the archive.',
  original: 'Original',
  corrected: 'Corrected',
  superseded: 'Superseded',
  readinessReady: 'Ready',
  readinessPending: 'Preparing',
  // Item 750 (D-810): the frozen snapshot's approval state, read-only here.
  snapshotApprovalPending: 'Approval pending',
  snapshotApprovalApproved: 'Approved snapshot',
  snapshotApprovalRejected: 'Rejected snapshot',
  // G14-B1 (D-843): approved, but a published amendment supersedes the
  // frozen numbers — the pill must never read as an attestation of the
  // current numbers.
  snapshotApprovalSuperseded: 'Approved before amendment',
  downloadAvailable: 'Available',
  downloadPending: 'Preparing',
  downloadUnavailable: 'Unavailable',
  download: 'Download',
  downloading: 'Preparing download…',
  downloadError: 'The download failed. Please try again.',
  copyLink: 'Copy link',
  linkCopied: 'Link copied. It expires {{date}}.',
  linkError: 'The link could not be created. Please try again.',
  details: 'Details',
  hideDetails: 'Hide details',
  loadingDetails: 'Loading details…',
  detailsError: 'Details could not be loaded.',
  revision: 'Revision {{revision}}',
  revisionLabel: 'Revision',
  issued: 'Issued {{date}}',
  issuedLabel: 'Issued',
  period: '{{from}} – {{to}}',
  contentHash: 'Content hash',
  totals: 'Statement totals',
  opening: 'Opening balance',
  credits: 'Total credits',
  debits: 'Total debits',
  closing: 'Closing balance',
  transactions: '{{count}} transactions',
  transactionsLabel: 'Transactions',
  artifacts: 'Files',
  kind: 'Type',
  kindOriginal: 'Original',
  kindRendition: 'Rendition',
  label: 'Label',
  language: 'Language',
  state: 'State',
  size: 'Size',
  actions: 'Actions',
  stateReady: 'Ready',
  stateStaged: 'Staged',
  stateVerifying: 'Verifying',
  stateFailed: 'Failed',
  notAvailable: 'Not available',
  page: 'Page {{page}} of {{pages}}',
  previous: 'Previous',
  next: 'Next',
  scopeNote: 'Each product, account and currency has its own statements. These are credit-account records, not bank deposit statements.',
  correctionsUnavailable: 'Corrections to Helper earnings and Business statements are issued by OxSteed as amendment versions of the statement. To request a correction, contact Support and include the account and statement period.',
  contactSupport: 'Contact Support',
});

const MONTH_NAMES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const PAGE_SIZE = 20;

function localizedDate(value, language, fallback) {
  if (!value) return fallback;
  const date = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return fallback;
  try {
    return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(date);
  }
}

function localizedDateTime(value, language, fallback) {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  try {
    return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(date);
  }
}

function monthName(month, language) {
  try {
    return new Intl.DateTimeFormat(language, { month: 'long', timeZone: 'UTC' })
      .format(new Date(Date.UTC(2026, month - 1, 1)));
  } catch {
    return String(month);
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '–';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

export default function StatementArchivePage({ product: productProp = 'oxsteed', embedded = false, accountScope = null }) {
  const { t, i18n } = useTranslation('credit');
  const [searchParams, setSearchParams] = useSearchParams();
  const language = (i18n.resolvedLanguage || i18n.language || 'en').split(/[-_]/)[0];
  const text = (key, options = {}) => t(`${ARCHIVE_STRINGS[key] ? 'archive' : 'statementCenter'}.${key}`, { defaultValue: ARCHIVE_STRINGS[key], ...options });

  const product = !embedded && Object.hasOwn(STATEMENT_PRODUCTS, searchParams.get('product'))
    ? searchParams.get('product') : (Object.hasOwn(STATEMENT_PRODUCTS, productProp) ? productProp : 'oxsteed');
  const filters = {
    product,
    accountId: accountScope ? accountScope.accountId : searchParams.get('accountId') || undefined,
    currency: accountScope?.currency || searchParams.get('currency') || undefined,
    year: searchParams.get('year') || undefined,
    month: searchParams.get('month') || undefined,
    page: Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1),
    perPage: PAGE_SIZE,
  };
  // D-748: a filter counts as active when the scope was narrowed beyond the
  // product default (product always defaults to oxsteed, so it never counts).
  const hasActiveFilters = Boolean(filters.year || filters.month || filters.accountId || filters.currency);

  const [accounts, setAccounts] = useState([]);
  // Inconsistency #3: an account-list failure must surface as an error, never
  // as a reassuring empty account list. accountsLoaded tracks whether the
  // list finished loading so the "no accounts" note only shows on success.
  const [accountsError, setAccountsError] = useState(false);
  const [accountsLoaded, setAccountsLoaded] = useState(false);
  const [archive, setArchive] = useState({ status: 'loading', items: [], page: 1, totalPages: 1, total: 0 });
  const [refreshTick, setRefreshTick] = useState(0);
  const [expanded, setExpanded] = useState({});
  const [downloadState, setDownloadState] = useState({});
  const [linkState, setLinkState] = useState({});
  // Review P2-550: per-statement transaction list linking to the
  // investigation view (/statements/:documentId/entries/:entryId).
  const [entriesState, setEntriesState] = useState({});

  async function loadEntries(documentId, page = 1) {
    setEntriesState(current => ({ ...current, [documentId]: { ...(current[documentId] || {}), status: 'loading' } }));
    try {
      const data = await listStatementEntries(documentId, { page, pageSize: 25 });
      setEntriesState(current => {
        const previous = page > 1 ? (current[documentId]?.entries || []) : [];
        return { ...current, [documentId]: { status: 'ready', entries: [...previous, ...(data.entries || [])], page, total: data.pagination?.total ?? 0 } };
      });
    } catch {
      setEntriesState(current => ({ ...current, [documentId]: { ...(current[documentId] || {}), status: 'error' } }));
    }
  }

  function renderEntries(item) {
    const state = entriesState[item.id];
    return <section className="sa-entries" aria-label={text('entriesTitle')}>
      <h3>{text('entriesTitle')}</h3>
      {!state ? <button type="button" onClick={() => loadEntries(item.id)}>{text('showEntries')}</button>
        : state.status === 'loading' && !state.entries?.length ? <p role="status">{text('entriesLoading')}</p>
          : state.status === 'error' && !state.entries?.length ? <p role="alert">{text('entriesError')} <button type="button" onClick={() => loadEntries(item.id)}>{text('retry')}</button></p>
            : !state.entries.length ? <p>{text('entriesEmpty')}</p>
              : <>
                <ul className="sa-entry-list">{state.entries.map(entry => <li key={entry.entryId}>
                  <span>{dateTime(entry.postedAt)}</span>{' · '}
                  <span>{entry.description || entry.type}</span>{' · '}
                  <bdi>{entry.creditCents ? `+${money(entry.creditCents, entry.currencyCode || item.currency)}` : `-${money(entry.debitCents, entry.currencyCode || item.currency)}`}</bdi>{' '}
                  <Link to={`/statements/${encodeURIComponent(item.id)}/entries/${encodeURIComponent(entry.entryId)}`}>{text('investigate')}</Link>
                </li>)}</ul>
                {state.entries.length < state.total && <button type="button" disabled={state.status === 'loading'} onClick={() => loadEntries(item.id, (state.page || 1) + 1)}>{text('moreEntries')}</button>}
              </>}
    </section>;
  }
  const requestRef = useRef(null);

  const settlement = STATEMENT_PRODUCTS[product].settlement;

  function updateFilters(next) {
    const params = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(next)) {
      if (value === undefined || value === null || value === '') params.delete(key);
      else params.set(key, String(value));
    }
    if (!('page' in next)) params.delete('page');
    setSearchParams(params);
  }

  const loadAccounts = useCallback(() => {
    let active = true;
    setAccountsError(false);
    setAccountsLoaded(false);
    setAccounts([]);
    const list = settlement ? () => listStatementScopes(product)
      : product === 'restaurant' ? listMyFoodRestaurantWallets : listOxsteedCreditAccounts;
    list().then(result => {
      if (!active) return;
      const visible = (Array.isArray(result) ? result : []).filter(entry => !accountScope || (
        settlement ? String(entry.accountId) === String(accountScope.accountId)
          : (entry.currencyCode === accountScope.currency && (product !== 'restaurant' || String(entry.restaurantId) === String(accountScope.restaurantId)))
      ));
      setAccounts(accountScope ? visible.map(entry => ({ ...entry, currencyCode: accountScope.currency || entry.currencyCode })) : visible);
      setAccountsLoaded(true);
    }).catch(() => {
      if (!active) return;
      setAccountsError(true);
      setAccountsLoaded(true);
    });
    return () => { active = false; };
  }, [product, settlement, accountScope?.accountId, accountScope?.restaurantId, accountScope?.currency]);

  useEffect(() => loadAccounts(), [loadAccounts]);

  const loadArchive = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setArchive(current => ({ ...current, status: 'loading' }));
    try {
      const result = await listArchive(filters, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setArchive({
        status: 'ready',
        items: Array.isArray(result?.items) ? result.items : [],
        page: Number(result?.page) || 1,
        perPage: Number(result?.perPage) || PAGE_SIZE,
        totalPages: Math.max(1, Number(result?.totalPages) || 1),
        total: Number(result?.total) || 0,
        // D-746: freshness describes the filtered scope's dataset, not the
        // page; the banner below renders it.
        freshness: result?.freshness || null,
        // D-748: months with no document inside the issued range.
        missingMonths: Array.isArray(result?.missingMonths) ? result.missingMonths : [],
        missingMonthsTotal: Number(result?.missingMonthsTotal) || 0,
      });
    } catch (failure) {
      if (controller.signal.aborted) return;
      setArchive(current => ({ ...current, status: 'error' }));
    }
  }, [searchParams, product, refreshTick]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadArchive();
    return () => requestRef.current?.abort();
  }, [loadArchive]);

  async function toggleDetails(item) {
    const id = item.id;
    if (expanded[id]?.open && expanded[id]?.status !== 'error') {
      setExpanded(current => ({ ...current, [id]: { ...current[id], open: false } }));
      return;
    }
    setExpanded(current => ({ ...current, [id]: { open: true, status: 'loading' } }));
    try {
      const document = await getArchiveDocument(id);
      setExpanded(current => ({ ...current, [id]: { open: true, status: 'ready', document } }));
    } catch {
      setExpanded(current => ({ ...current, [id]: { open: true, status: 'error' } }));
    }
  }

  async function downloadItem(item, artifact) {
    const key = `${item.id}:${artifact.id}`;
    if (downloadState[key] === 'busy') return;
    setDownloadState(current => ({ ...current, [key]: 'busy' }));
    try {
      const response = await downloadArchiveDocument(item.id, {
        language: artifact.language,
        kind: artifact.kind,
        label: artifact.label || undefined,
      });
      const blob = response.data;
      if (!(blob instanceof Blob) || !blob.size) throw new Error('Invalid download');
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `credit-statement-${item.period.from}-${item.period.to}-${artifact.language}.pdf`;
      document.body.appendChild(anchor);
      try { anchor.click(); } finally {
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setDownloadState(current => ({ ...current, [key]: 'done' }));
    } catch {
      setDownloadState(current => ({ ...current, [key]: 'error' }));
    }
  }

  async function copyLink(item, artifact) {
    const key = `${item.id}:${artifact.id}`;
    if (linkState[key] === 'busy') return;
    setLinkState(current => ({ ...current, [key]: 'busy' }));
    try {
      const link = await getArchiveDownloadLink(item.id, {
        language: artifact.language,
        kind: artifact.kind,
        label: artifact.label || undefined,
      });
      if (!link?.url) throw new Error('Invalid link');
      await navigator.clipboard.writeText(link.url);
      setLinkState(current => ({ ...current, [key]: { url: link.url, expiresAt: link.expiresAt } }));
    } catch {
      setLinkState(current => ({ ...current, [key]: 'error' }));
    }
  }

  const accountName = entry => entry.name || entry.restaurantName || text(STATEMENT_PRODUCTS[product].label);
  const currencies = [...new Set(accounts.map(entry => entry.currencyCode).filter(code => /^[A-Z]{3}$/.test(code || '')))].sort();
  const currentYear = new Date().getUTCFullYear();
  const years = Array.from({ length: currentYear - 2019 }, (_, index) => currentYear - index);

  const date = value => localizedDate(value, language, text('notAvailable'));
  const dateTime = value => localizedDateTime(value, language, text('notAvailable'));
  const money = (amount, currency) => formatStatementMoney(amount, currency, language);

  // Inconsistency #4: the archive totals envelope uses generic field names
  // (openingMinor/creditsMinor/debitsMinor/closingMinor) for every product,
  // so each slot is labeled with the product's own accounting vocabulary.
  // The debit slot is a combined total for helper_earnings (settled payouts
  // plus status removals) and business (collected-or-adjusted plus
  // cancelled), so it gets one combined label rather than two invented rows.
  function balanceRows(totals) {
    const amounts = [totals.openingMinor, totals.creditsMinor, totals.debitsMinor, totals.closingMinor];
    const labels = product === 'helper_earnings' ? [
      t('archive.helperTotalsOpening'), t('archive.helperTotalsPosted'),
      t('archive.helperTotalsOutgo'), t('archive.helperTotalsClosing'),
    ] : product === 'business' ? [
      t('archive.businessTotalsOpening'), t('archive.businessTotalsInvoiced'),
      t('archive.businessTotalsOutgo'), t('archive.businessTotalsClosing'),
    ] : product === 'restaurant_settlement' ? [
      t('archive.settlementTotalsOpening'), t('archive.settlementTotalsCredits'),
      t('archive.settlementTotalsDebits'), t('archive.settlementTotalsClosing'),
    ] : [text('opening'), text('credits'), text('debits'), text('closing')];
    return labels.map((label, index) => ({ key: `${product}-${index}`, label, amount: amounts[index] }));
  }

  function statusBadge(item) {
    if (item.superseded) return <span className="sa-badge sa-badge-muted">{text('superseded')}</span>;
    if (item.corrected) return <span className="sa-badge sa-badge-warn">{text('corrected')}</span>;
    return <span className="sa-badge"><LockKeyhole size={13} aria-hidden="true" />{text('original')}</span>;
  }

  function readinessBadge(item) {
    if (item.readiness === 'ready') return <span className="sa-pill sa-pill-ready food-finance-status" data-tone="ok">{text('readinessReady')}</span>;
    return <span className="sa-pill">{text('readinessPending')}</span>;
  }

  // Item 750 (D-810): approval state only; the archive never offers the
  // action (decisions live on the admin statement-operations page).
  // G14-B5 (D-851): a decided pill names its decider — a truncated UUID
  // is not a person.
  function approvalBadge(item) {
    const approval = item.snapshotApproval;
    if (!approval) return null;
    const decider = approval.decidedByName ? ` · ${approval.decidedByName}` : '';
    if (approval.status === 'approved' && approval.superseded) return <span className="sa-pill sa-pill-muted">{text('snapshotApprovalSuperseded')}{decider}</span>;
    if (approval.status === 'approved') return <span className="sa-pill sa-pill-ready food-finance-status" data-tone="ok">{text('snapshotApprovalApproved')}{decider}</span>;
    // G14-B8 (D-855): rejection changes nothing about the snapshot or
    // its document (D-810), so the pill says so and links to the
    // amendment flow — corrections are requested through Support.
    if (approval.status === 'rejected') return <Link to="/support/escalation" className="sa-pill sa-pill-muted">{text('snapshotApprovalRejected')}{decider}</Link>;
    return <span className="sa-pill">{text('snapshotApprovalPending')}</span>;
  }

  function downloadBadge(item) {
    if (item.downloadStatus === 'available') return <span className="sa-pill sa-pill-ready food-finance-status" data-tone="ok">{text('downloadAvailable')}</span>;
    if (item.downloadStatus === 'pending') return <span className="sa-pill">{text('downloadPending')}</span>;
    return <span className="sa-pill sa-pill-muted">{text('downloadUnavailable')}</span>;
  }

  function renderArtifactRow(item, artifact) {
    const key = `${item.id}:${artifact.id}`;
    const busy = downloadState[key] === 'busy' || linkState[key] === 'busy';
    const link = linkState[key] && typeof linkState[key] === 'object' ? linkState[key] : null;
    return <tr key={artifact.id}>
      <td>{artifact.kind === 'original' ? text('kindOriginal') : text('kindRendition')}</td>
      <td>{artifact.label || '–'}</td>
      <td>{artifact.language}</td>
      {(() => {
        const artifactState = String(artifact?.state || 'unknown');
        const labelKey = `state${artifactState.charAt(0).toUpperCase()}${artifactState.slice(1)}`;
        return <td>{text(labelKey, { defaultValue: artifactState })}</td>;
      })()}
      <td>{formatBytes(artifact.byteLength)}</td>
      <td><div className="sa-row-actions">
        <button type="button" disabled={busy || artifact.state !== 'ready'} onClick={() => downloadItem(item, artifact)}>
          <Download size={15} aria-hidden="true" />{text(downloadState[key] === 'busy' ? 'downloading' : 'download')}
        </button>
        {!item.readOnly && <button type="button" disabled={busy || artifact.state !== 'ready'} onClick={() => copyLink(item, artifact)}>
          <Link2 size={15} aria-hidden="true" />{text('copyLink')}
        </button>}
      </div>
      {downloadState[key] === 'error' && <p className="sa-inline-error" role="alert">{text('downloadError')}</p>}
      {linkState[key] === 'error' && <p className="sa-inline-error" role="alert">{text('linkError')}</p>}
      {link && <p className="sa-inline-note" role="status">{text('linkCopied', { date: dateTime(link.expiresAt) })}</p>}
      </td>
    </tr>;
  }

  function renderDetails(item) {
    const detail = expanded[item.id];
    if (!detail?.open) return null;
    if (detail.status === 'loading') return <div className="sa-details" role="status">{text('loadingDetails')}</div>;
    if (detail.status === 'error' || !detail.document) {
      return <div className="sa-details"><p role="alert">{text('detailsError')}</p>
        <button type="button" onClick={() => toggleDetails(item)}>{text('retry')}</button></div>;
    }
    const document = detail.document;
    const readOnly = document.readOnly || item.readOnly;
    const artifacts = document.kind === 'amendment' ? [document.amendment?.artifact].filter(Boolean)
      : [...(document.artifacts?.originals || []), ...(document.artifacts?.renditions || [])];
    return <div className="sa-details">
      <dl className="sa-meta">
        <div><dt>{text('revisionLabel')}</dt><dd>{document.revision}</dd></div>
        <div><dt>{text('issuedLabel')}</dt><dd>{dateTime(document.issuedAt)}</dd></div>
        <div><dt>{text('transactionsLabel')}</dt><dd>{document.totals?.transactionCount ?? text('notAvailable')}</dd></div>
      </dl>
      {(document.totals?.openingMinor != null) && <dl className="sa-balances food-finance-summary">
        {balanceRows(document.totals)
          .map(({ key, label, amount }) => amount != null && <div key={key}><dt>{label}</dt><dd><bdi>{money(amount, document.currency)}</bdi></dd></div>)}
      </dl>}
      {document.contentHash && <details className="sa-hash"><summary>{text('contentHash')}</summary><code dir="ltr">{document.contentHash}</code></details>}
      {document.amendment?.reason && <p>{document.amendment.reason}</p>}
      <h3>{text('artifacts')}</h3>
      {!artifacts.length ? <p>{text('downloadUnavailable')}</p> : <div className="sa-table-scroll food-finance-table-wrap" role="region" aria-label={text('artifacts')} tabIndex={0}>
        <table><thead><tr>{['kind', 'label', 'language', 'state', 'size', 'actions'].map(key =>
          <th key={key} scope="col">{text(key)}</th>)}</tr></thead>
          <tbody>{artifacts.map(artifact => renderArtifactRow({ ...item, readOnly }, artifact))}</tbody></table>
      </div>}
      {!readOnly && document.kind !== 'amendment' && renderEntries(item)}
      {!readOnly && <StatementReport product={product} documentId={item.id} />}
      {!readOnly && document.kind === 'amendment' && document.amendment?.correctionId && (
        <CorrectionDiff product={product} documentId={item.id} correctionId={document.amendment.correctionId} />
      )}
    </div>;
  }

  const Content = embedded ? 'div' : 'main';
  const exportAccounts = accounts.filter(account => !account.readOnly);
  return <div className={`statement-archive-shell${embedded ? ' statement-center-embedded' : ''}`} dir={i18n.dir(language)}>
    {!embedded && <PageMeta title={text('title')} description={text('description')} noIndex />}
    {!embedded && <Navbar />}
    <Content className="statement-archive-page food-experience food-experience--finance statement-finance-page">
      {!embedded && <Link to="/statements" className="sa-back"><ArrowLeft size={16} aria-hidden="true" />{text('back')}</Link>}
      {!embedded && <header className="sa-header statement-finance-header"><FileText size={30} aria-hidden="true" /><div><h1>{text('title')}</h1><p>{text('description')}</p></div></header>}
      <p className="sa-scope">{text(settlement ? 'settlementScopeNote' : 'scopeNote')}</p>
      {statementCorrectionNotice(product) && <p className="sa-scope" role="note">{text(statementCorrectionNotice(product))} <Link to="/support/escalation">{text('contactSupport')}</Link></p>}
      {(!settlement || exportAccounts.length > 0) && (
        <details className="sa-export-disclosure"><summary>{text('export')}</summary><StatementExportPanel product={product} accounts={exportAccounts} /></details>
      )}

      {accountsError && <div className="sa-state" role="alert">
        <p>{t('archive.accountsLoadError')}</p>
        <button type="button" onClick={loadAccounts}>{t('archive.retry')}</button>
      </div>}

      <form className="sa-filters food-finance-panel" onSubmit={event => event.preventDefault()}>
        {!accountScope && <div className="sa-field"><label htmlFor="archive-account">{text('account')}</label>
          <select id="archive-account" value={filters.accountId || ''} onChange={event => updateFilters({ accountId: event.target.value || undefined })}>
            <option value="">{text('allAccounts')}</option>
            {accounts.map(entry => entry.accountId && <option key={entry.accountId} value={entry.accountId}>
              {text('accountOption', { name: accountName(entry), currency: entry.currencyCode })}
            </option>)}
          </select>
          {accountsLoaded && !accountsError && accounts.length === 0
            && <p className="sa-inline-muted" role="status">{t('archive.noAccounts')}</p>}</div>}
        {(!accountScope || !accountScope.currency) && <div className="sa-field"><label htmlFor="archive-currency">{text('currency')}</label>
          <input id="archive-currency" list="archive-currencies" value={filters.currency || ''} maxLength={3}
            placeholder={text('allCurrencies')} onChange={event => updateFilters({ currency: event.target.value.toUpperCase() || undefined })} />
          <datalist id="archive-currencies">{currencies.map(code => <option key={code} value={code} />)}</datalist></div>}
        <div className="sa-field"><label htmlFor="archive-year">{text('year')}</label>
          <select id="archive-year" value={filters.year || ''} onChange={event => updateFilters({ year: event.target.value || undefined })}>
            <option value="">{text('allYears')}</option>
            {years.map(value => <option key={value} value={value}>{value}</option>)}
          </select></div>
        <div className="sa-field"><label htmlFor="archive-month">{text('month')}</label>
          <select id="archive-month" value={filters.month || ''} onChange={event => updateFilters({ month: event.target.value || undefined })}>
            <option value="">{text('allMonths')}</option>
            {MONTH_NAMES.map(value => <option key={value} value={value}>{monthName(value, language)}</option>)}
          </select></div>
        <button type="button" className="sa-refresh" onClick={() => setRefreshTick(tick => tick + 1)} disabled={archive.status === 'loading'}>
          <RefreshCw size={16} aria-hidden="true" />{text('refresh')}
        </button>
      </form>

      {archive.status === 'ready' && archive.freshness?.state === 'stale' && <p className="sa-freshness sa-freshness-stale" role="alert">{text('freshnessStale', { month: formatPeriodMonth(archive.freshness.expectedPeriod, language) })}</p>}
      {archive.status === 'ready' && archive.freshness?.state === 'pending' && <p className="sa-freshness" role="status">{text('freshnessPending', { month: formatPeriodMonth(archive.freshness.expectedPeriod, language) })}</p>}
      {archive.status === 'ready' && (archive.missingMonthsTotal || 0) > 0 && <p className="sa-freshness sa-freshness-stale" role="alert">{
        archive.missingMonthsTotal > 3
          ? text('missingMonthsMore', { months: (archive.missingMonths || []).slice(0, 3).map(value => formatPeriodMonth(value, language)).join(', '), count: archive.missingMonthsTotal - 3 })
          : text('missingMonths', { months: (archive.missingMonths || []).map(value => formatPeriodMonth(value, language)).join(', ') })
      }</p>}

      {archive.status === 'loading' ? <div className="sa-state" role="status">{text('loading')}</div>
        : archive.status === 'error' ? <div className="sa-state" role="alert"><p>{text('loadError')}</p>
          <button type="button" onClick={() => setRefreshTick(tick => tick + 1)}>{text('retry')}</button></div>
          : !archive.items.length ? <div className="sa-state" role="status"><h2>{text(hasActiveFilters ? 'emptyFiltered' : 'empty')}</h2><p>{text(hasActiveFilters ? 'emptyFilteredBody' : 'emptyBody')}</p></div>
            : <>
              <ul className="sa-list">
                {archive.items.map(item => <li key={item.id} className="sa-item food-finance-panel">
                  <div className="sa-item-main">
                    <div>
                      <div className="sa-item-badges">{statusBadge(item)}{readinessBadge(item)}{approvalBadge(item)}{downloadBadge(item)}</div>
                      <h2>{text('period', { from: date(item.period.from), to: date(item.period.to) })}</h2>
                      <p>{text('issued', { date: date(item.issuedAt) })} · {text('revision', { revision: item.revision })}</p>
                      <p className="sa-item-meta"><bdi>{(() => { const matched = accounts.find(account => String(account.accountId) === String(item.accountId) && (!account.currencyCode || account.currencyCode === item.currency)); return matched?.name || matched?.restaurantName ? `${matched.name || matched.restaurantName} · ` : ''; })()}{item.currency}</bdi>{item.languages.length ? ` · ${item.languages.join(', ').toUpperCase()}` : ''}</p>
                    </div>
                    <div className="sa-item-actions">
                      <Link to={statementAccessiblePath(item)}>{text('accessible')}</Link>
                      <button type="button" onClick={() => toggleDetails(item)} aria-expanded={Boolean(expanded[item.id]?.open)}>
                        {text(expanded[item.id]?.open ? 'hideDetails' : 'details')}<ChevronDown size={15} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  {renderDetails(item)}
                  {item.versions?.length > 0 && <section aria-label={text('versions')}>
                    <h3>{text('versions')}</h3>
                    <ul className="sa-list">{item.versions.map(version => <li key={version.id} className="sa-item food-finance-panel">
                      <p>{text('revision', { revision: version.revision })} · {text('issued', { date: date(version.issuedAt) })}</p>
                      <p>{version.amendment?.reason}</p>
                      <div className="sa-item-actions">
                        <Link to={statementAccessiblePath(version)}>{text('accessible')}</Link>
                        <button type="button" onClick={() => toggleDetails(version)} aria-expanded={Boolean(expanded[version.id]?.open)}>{text('details')}</button>
                      </div>
                      {renderDetails(version)}
                    </li>)}</ul>
                  </section>}
                </li>)}
              </ul>
              <nav className="sa-pagination" aria-label={text('page', { page: archive.page, pages: archive.totalPages })}>
                <button type="button" disabled={archive.page <= 1} onClick={() => updateFilters({ page: archive.page - 1 })}>{text('previous')}</button>
                <span aria-live="polite" aria-atomic="true">{text('page', { page: archive.page, pages: archive.totalPages })}</span>
                <button type="button" disabled={archive.page >= archive.totalPages} onClick={() => updateFilters({ page: archive.page + 1 })}>{text('next')}</button>
              </nav>
            </>}
    </Content>
    {!embedded && <Footer />}
  </div>;
}
