import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Eye, EyeOff, History, RefreshCw, Search, X } from 'lucide-react';
import api from '../../api/axios';
import logger from '../../utils/logger';
import { pagePatternMatches, refreshHiddenPagePatterns } from '../../utils/pageVisibilityClient';
import './PageVisibilityPage.css';

// Admin: public page visibility control, beside Profile Visibility.
// Search any public route, hide it with a required reason, restore it,
// full audit log. Hiding is pattern-based: an exact row hides one page
// ("/careers/salaries"), a section row hides a whole section
// ("/careers/*"). Hidden pages return 404 for the public and drop out of
// navigation, search, Discover, and the sitemap; admins still see them
// with the orange banner. D-1756 (404), D-1757 (single admin, no second
// approval), D-1758 (grant manage_page_visibility), D-1764 (reason codes).
//
// v1 excludes the profile system's scheduled, bulk, and approval
// machinery on purpose; see docs/page-visibility-spec.md.

const REASONS = ['incomplete_profile', 'non_compliance', 'admin_decision', 'incomplete_content', 'other'];
const PAGE_SIZE = 25;

function sectionDisplayName(section) {
  if (!section) return '';
  return section.charAt(0).toUpperCase() + section.slice(1);
}

export default function PageVisibilityPage() {
  const { t } = useTranslation();
  const copy = useCallback((key, options) => t(`adminPageVisibility.${key}`, options), [t]);

  const [query, setQuery] = useState('');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [visibilityFilter, setVisibilityFilter] = useState('all');
  const [results, setResults] = useState([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [pageInfo, setPageInfo] = useState({ page: 1, limit: PAGE_SIZE, total: 0, hasMore: false });
  const [counts, setCounts] = useState(null);
  const [countsLoading, setCountsLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoringKey, setRestoringKey] = useState(null);
  const searchRequest = useRef(0);

  // Hide dialog
  const [hideTarget, setHideTarget] = useState(null);
  const [hideReason, setHideReason] = useState('');
  const [hideNote, setHideNote] = useState('');
  const [hideError, setHideError] = useState('');
  const dialogRef = useRef(null);
  const previouslyFocused = useRef(null);

  // Audit trail (collapsed by default, single-open house style)
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditEntries, setAuditEntries] = useState([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditLoaded, setAuditLoaded] = useState(false);

  const reasonLabel = (reason) => {
    const camel = reason.charAt(0).toUpperCase() + reason.slice(1).replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    return copy(`reason${camel}`);
  };

  const search = useCallback(async (nextQuery, nextSection, nextVisibility, nextPage = 1) => {
    const q = nextQuery.trim();
    const requestId = ++searchRequest.current;
    setLoading(true);
    setError('');
    try {
      const { data } = await api.get('/admin/page-visibility/search', {
        params: {
          q: q || undefined,
          section: nextSection,
          visibility: nextVisibility,
          page: nextPage,
          limit: PAGE_SIZE,
        },
      });
      if (requestId !== searchRequest.current) return;
      setResults(data.results || []);
      setPageInfo({
        page: data.page || nextPage,
        limit: data.limit || PAGE_SIZE,
        total: data.total || 0,
        hasMore: !!data.hasMore,
      });
      setSearched(true);
    } catch (err) {
      if (requestId !== searchRequest.current) return;
      logger.error('page visibility search failed', { message: err.message });
      setError(copy('error'));
    } finally {
      if (requestId === searchRequest.current) setLoading(false);
    }
  }, [copy]);

  const loadCounts = useCallback(async () => {
    setCountsLoading(true);
    try {
      const { data } = await api.get('/admin/page-visibility/counts');
      setCounts(data || null);
    } catch (err) {
      logger.error('page visibility counts failed', { message: err.message });
    } finally {
      setCountsLoading(false);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    try {
      const { data } = await api.get('/admin/page-visibility/audit', { params: { limit: 50 } });
      setAuditEntries(data.entries || []);
      setAuditLoaded(true);
    } catch (err) {
      logger.error('page visibility audit failed', { message: err.message });
      setError(copy('error'));
    } finally {
      setAuditLoading(false);
    }
  }, [copy]);

  // Browse-all on mount (empty q means browse), then refresh after typing
  // pauses so the list feels immediate. The explicit Search button stays
  // for keyboard and assistive-technology users.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      search(query, sectionFilter, visibilityFilter, page);
    }, query.trim().length === 0 && !searched ? 0 : 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, sectionFilter, visibilityFilter, page]);

  useEffect(() => {
    loadCounts();
  }, [loadCounts]);

  useEffect(() => {
    if (auditOpen && !auditLoaded) loadAudit();
  }, [auditOpen, auditLoaded, loadAudit]);

  // Hide dialog: Escape closes, focus moves in on open and is restored
  // on close.
  useEffect(() => {
    if (!hideTarget) return undefined;
    previouslyFocused.current = document.activeElement;
    const timer = window.setTimeout(() => {
      const firstFocusable = dialogRef.current?.querySelector(
        'button:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      (firstFocusable || dialogRef.current)?.focus();
    }, 0);
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setHideTarget(null);
        setHideError('');
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused.current?.focus) previouslyFocused.current.focus();
    };
  }, [hideTarget]);

  const refresh = () => search(query, sectionFilter, visibilityFilter, page);

  const openHideDialog = (row) => {
    setHideTarget(row);
    setHideReason('');
    setHideNote('');
    setHideError('');
  };

  const submitHide = async () => {
    if (!hideTarget || !hideReason) {
      setHideError(copy('hideError'));
      return;
    }
    setSaving(true);
    setHideError('');
    try {
      await api.post('/admin/page-visibility/hide', {
        pattern: hideTarget.pattern,
        scope: hideTarget.scope,
        reason: hideReason,
        note: hideNote.trim() || undefined,
      });
      setHideTarget(null);
      setHideNote('');
      await refreshHiddenPagePatterns();
      await refresh();
      await loadCounts();
    } catch (err) {
      logger.error('page visibility hide failed', { message: err.message });
      setHideError(err?.response?.data?.error || copy('error'));
    } finally {
      setSaving(false);
    }
  };

  const restoreRow = async (row) => {
    const key = `${row.scope}:${row.pattern}`;
    setRestoringKey(key);
    setError('');
    try {
      await api.post('/admin/page-visibility/restore', { pattern: row.pattern, scope: row.scope });
      await refreshHiddenPagePatterns();
      await refresh();
      await loadCounts();
      if (auditLoaded) await loadAudit();
    } catch (err) {
      logger.error('page visibility restore failed', { message: err.message });
      setError(err?.response?.data?.error || copy('error'));
    } finally {
      setRestoringKey(null);
    }
  };

  const viewPathFor = (row) => {
    if (row.scope === 'section') return row.pattern.replace(/\/\*$/, '') || '/';
    return row.pattern;
  };

  const sections = ['all', ...[...new Set(results.map((row) => row.section).filter(Boolean))].sort()];

  return (
    <div className="page-visibility-admin">
      <h1 className="pv-page-title">
        <EyeOff size={26} aria-hidden />{copy('title')}
      </h1>
      <p className="pv-page-subtitle">{copy('description')}</p>

      <div className="pv-page-stats" data-testid="pv-page-stats">
        <div className="pv-page-stat">
          <div className="pv-page-stat-number">{countsLoading ? '…' : (counts?.total_routes ?? '—')}</div>
          <div className="pv-page-stat-label">{copy('statTotalRoutes')}</div>
        </div>
        <div className="pv-page-stat">
          <div className="pv-page-stat-number">{countsLoading ? '…' : (counts?.hidden_now ?? '—')}</div>
          <div className="pv-page-stat-label">{copy('statHiddenNow')}</div>
        </div>
        <div className="pv-page-stat">
          <div className="pv-page-stat-number">{countsLoading ? '…' : (counts?.sections_hidden ?? '—')}</div>
          <div className="pv-page-stat-label">{copy('statSectionsHidden')}</div>
        </div>
        <div className="pv-page-stat">
          <div className="pv-page-stat-number">{countsLoading ? '…' : (counts?.actions_this_month ?? '—')}</div>
          <div className="pv-page-stat-label">{copy('statActionsThisMonth')}</div>
        </div>
      </div>

      <div className="pv-page-card">
        <div className="pv-page-search-row">
          <div className="pv-page-search-field">
            <Search size={16} aria-hidden />
            <input
              className="pv-page-input"
              type="search"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1); }}
              onKeyDown={(e) => { if (e.key === 'Enter') search(query, sectionFilter, visibilityFilter, 1); }}
              placeholder={copy('searchPlaceholder')}
              aria-label={copy('searchPlaceholder')}
              data-testid="pv-search-input"
            />
          </div>
          <select
            className="pv-page-select"
            value={sectionFilter}
            onChange={(e) => { setSectionFilter(e.target.value); setPage(1); }}
            aria-label={copy('sectionFilter')}
            data-testid="pv-section-filter"
          >
            {sections.map((section) => (
              <option key={section} value={section}>
                {section === 'all' ? copy('sectionAll') : sectionDisplayName(section)}
              </option>
            ))}
          </select>
          <select
            className="pv-page-select"
            value={visibilityFilter}
            onChange={(e) => { setVisibilityFilter(e.target.value); setPage(1); }}
            aria-label={copy('visibilityFilter')}
            data-testid="pv-visibility-filter"
          >
            <option value="all">{copy('visibilityAll')}</option>
            <option value="visible">{copy('visibilityVisible')}</option>
            <option value="hidden">{copy('visibilityHidden')}</option>
          </select>
          <button
            type="button"
            className="pv-page-btn pv-page-btn-primary"
            onClick={() => search(query, sectionFilter, visibilityFilter, 1)}
            disabled={loading}
            data-testid="pv-search-button"
          >
            {loading ? copy('searching') : copy('search')}
          </button>
          <button
            type="button"
            className="pv-page-btn"
            onClick={refresh}
            disabled={loading}
            aria-label={copy('refresh')}
            data-testid="pv-refresh"
          >
            <RefreshCw size={15} aria-hidden />
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="pv-page-card pv-page-error">{error}</div>
      )}

      {!searched && !loading && (
        <p className="pv-page-muted">{copy('browsePrompt')}</p>
      )}

      {searched && !loading && results.length === 0 && (
        <p className="pv-page-muted">{copy('noResults')}</p>
      )}

      {searched && results.length > 0 && (
        <div className="pv-page-card">
          <p className="pv-page-muted">{copy('resultCount', { count: pageInfo.total })}</p>
          <div className="pv-page-table-wrap" data-testid="pv-results">
            <table className="pv-page-table">
              <thead>
                <tr>
                  <th>{copy('columnPage')}</th>
                  <th>{copy('columnSection')}</th>
                  <th>{copy('columnPattern')}</th>
                  <th>{copy('columnVisibility')}</th>
                  <th>{copy('columnHiddenBy')}</th>
                  <th>{copy('columnActions')}</th>
                </tr>
              </thead>
              <tbody>
                {results.map((row) => {
                  const key = `${row.scope}:${row.pattern}`;
                  const viewPath = viewPathFor(row);
                  const hasParam = viewPath.includes(':');
                  return (
                    <tr key={key}>
                      <td data-label={copy('columnPage')}>
                        <div className="pv-page-path">{row.pattern}</div>
                        {row.title && <div className="pv-page-title-sub">{row.title}</div>}
                      </td>
                      <td data-label={copy('columnSection')}>{sectionDisplayName(row.section)}</td>
                      <td data-label={copy('columnPattern')}>
                        <span className="pv-page-badge pv-page-badge-pattern">
                          {row.scope === 'section' ? copy('patternSection') : copy('patternExact')}
                        </span>
                      </td>
                      <td data-label={copy('columnVisibility')}>
                        {row.is_hidden ? (
                          <span className="pv-page-badge pv-page-badge-hidden">
                            <EyeOff size={13} aria-hidden />{copy('statusHidden')}
                          </span>
                        ) : (
                          <span className="pv-page-badge pv-page-badge-visible">
                            <Eye size={13} aria-hidden />{copy('statusVisible')}
                          </span>
                        )}
                      </td>
                      <td data-label={copy('columnHiddenBy')}>
                        {row.is_hidden ? (
                          <div className="pv-page-hidden-by">
                            {row.hidden_by_name || copy('hiddenByUnknown')}
                            {row.hidden_at && ` · ${new Date(row.hidden_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`}
                            {row.hidden_reason && (
                              <div className="pv-page-hidden-by-reason">
                                {copy('hiddenByReason', { reason: reasonLabel(row.hidden_reason) })}
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="pv-page-muted">—</span>
                        )}
                      </td>
                      <td data-label={copy('columnActions')}>
                        <div className="pv-page-row-actions">
                          {row.is_hidden ? (
                            <button
                              type="button"
                              className="pv-page-btn"
                              disabled={saving || restoringKey === key}
                              onClick={() => restoreRow(row)}
                              data-testid="pv-restore"
                            >
                              {restoringKey === key ? copy('restoring') : copy('restore')}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="pv-page-btn pv-page-btn-danger"
                              disabled={saving}
                              onClick={() => openHideDialog(row)}
                              data-testid="pv-hide"
                            >
                              {copy('hide')}
                            </button>
                          )}
                          {!hasParam && (
                            <button
                              type="button"
                              className="pv-page-btn pv-page-btn-ghost"
                              onClick={() => window.open(viewPath, '_blank', 'noopener')}
                              data-testid="pv-view"
                            >
                              {copy('view')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {searched && (pageInfo.total > pageInfo.limit || pageInfo.page > 1) && (
        <div className="pv-page-pagination">
          <button type="button" className="pv-page-btn" disabled={loading || page <= 1} onClick={() => setPage((current) => current - 1)}>
            <ChevronLeft size={16} aria-hidden /> {copy('previous')}
          </button>
          <span className="pv-page-muted">
            {copy('pageOf', { page: pageInfo.page, pages: Math.max(1, Math.ceil(pageInfo.total / pageInfo.limit)) })}
          </span>
          <button type="button" className="pv-page-btn" disabled={loading || !pageInfo.hasMore} onClick={() => setPage((current) => current + 1)}>
            {copy('next')} <ChevronRight size={16} aria-hidden />
          </button>
        </div>
      )}

      <div className="pv-page-card">
        <button
          type="button"
          className="pv-page-btn pv-page-section-toggle"
          onClick={() => setAuditOpen((open) => !open)}
          aria-expanded={auditOpen}
          data-testid="pv-audit-toggle"
        >
          <History size={15} aria-hidden />
          {copy('auditTitle')}
          {auditOpen && auditEntries.length > 0 && (
            <span className="pv-page-badge pv-page-badge-pattern">{auditEntries.length}</span>
          )}
        </button>
        {auditOpen && (
          <div data-testid="pv-audit">
            <p className="pv-page-muted">{copy('auditDescription')}</p>
            {auditLoading ? (
              <p className="pv-page-muted">{copy('auditLoading')}</p>
            ) : auditEntries.length === 0 ? (
              <p className="pv-page-muted">{copy('noAuditEntries')}</p>
            ) : (
              <ul className="pv-page-audit-list">
                {auditEntries.map((entry) => (
                  <li key={entry.id}>
                    <strong>{entry.action === 'hide' ? copy('auditHide') : copy('auditRestore')}</strong>
                    {' '}
                    <span className="pv-page-path">{entry.pattern}</span>
                    {' · '}
                    {entry.actor_name || copy('hiddenByUnknown')}
                    {entry.reason && ` · ${copy('auditReason', { reason: reasonLabel(entry.reason) })}`}
                    {entry.note && <div className="pv-page-muted">{entry.note}</div>}
                    {entry.created_at && (
                      <div><time>{new Date(entry.created_at).toLocaleString()}</time></div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {hideTarget && (
        <div className="pv-page-dialog-overlay" onClick={() => { setHideTarget(null); setHideError(''); }}>
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="pv-hide-dialog-title"
            className="pv-page-dialog"
            onClick={(event) => event.stopPropagation()}
            data-testid="pv-hide-dialog"
          >
            <div className="pv-page-dialog-head">
              <h2 id="pv-hide-dialog-title">{copy('hideDialogTitle', { pattern: hideTarget.pattern })}</h2>
              <button
                type="button"
                className="pv-page-dialog-close"
                onClick={() => { setHideTarget(null); setHideError(''); }}
                aria-label={copy('cancel')}
              >
                <X size={18} aria-hidden />
              </button>
            </div>
            <p className="pv-page-muted">{copy('hideDialogIntro')}</p>
            <label className="pv-page-field-label" htmlFor="pv-hide-reason">
              {copy('reasonLabel')}
            </label>
            <select
              id="pv-hide-reason"
              className="pv-page-select"
              value={hideReason}
              onChange={(e) => setHideReason(e.target.value)}
              data-testid="pv-hide-reason"
            >
              <option value="" disabled>{copy('reasonSelect')}</option>
              {REASONS.map((reason) => (
                <option key={reason} value={reason}>{reasonLabel(reason)}</option>
              ))}
            </select>
            <label className="pv-page-field-label" htmlFor="pv-hide-note">
              {copy('noteLabel')}
            </label>
            <textarea
              id="pv-hide-note"
              className="pv-page-textarea"
              value={hideNote}
              onChange={(e) => setHideNote(e.target.value)}
              placeholder={copy('notePlaceholder')}
              maxLength={280}
              data-testid="pv-hide-note"
            />
            <div className="pv-page-warning">{copy('hideWarning')}</div>
            {hideError && (
              <p role="alert" className="pv-page-form-error">{hideError}</p>
            )}
            <div className="pv-page-dialog-actions">
              <button
                type="button"
                className="pv-page-btn"
                disabled={saving}
                onClick={() => { setHideTarget(null); setHideError(''); }}
              >
                {copy('cancel')}
              </button>
              <button
                type="button"
                className="pv-page-btn pv-page-btn-danger"
                disabled={saving || !hideReason}
                onClick={submitHide}
                data-testid="pv-confirm-hide"
              >
                {saving ? copy('hiding') : copy('confirmHide')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Re-exported for the banner and tests: find the rule that hides a path
// among admin search rows (exact or section, D-1761 semantics).
export function findHidingRule(rows, path) {
  if (!Array.isArray(rows)) return null;
  return rows.find((row) => pagePatternMatches(row?.pattern, row?.scope, path)) || null;
}
