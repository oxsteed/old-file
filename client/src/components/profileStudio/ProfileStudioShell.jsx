import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { groupProfileStudioSections } from '../../utils/profileStudio';
import '../../styles/ProfileStudio.css';

/**
 * Shared Profile Studio chrome for Business + Helper Edit Profile.
 * RTL: LanguageContext sets <html dir>; do not set dir on this shell.
 *
 * props:
 * - title, subtitle
 * - sections: { id, label, complete?, group?, count? }[]
 *   group: nav heading the section belongs under; when any section carries
 *   one the nav renders grouped in first-seen order, otherwise flat.
 *   count: number badge shown on the nav button (e.g. Services, Skills).
 * - activeSection, onSectionChange
 * - dirty, saving, onSave, onDiscard?, saveLabel?
 * - hideSave?: boolean — hide the entire sticky bar
 * - showSaveActions?: boolean — when false, bar shows status only (CRUD auto-save)
 * - statusMessage?: string — override dirty/clean copy
 * - statusHint?: string | null — override / hide shortcut hint (null hides)
 * - completenessStrip?: { pct, doneCount, total, checks: [{ label, done, target }],
 *   nextTarget, nextLabel, onNext } — when present, a strip under the header
 *   shows the bar, the checks by name, and a Next link that calls onNext
 *   with the first missing check's target. When absent, nothing extra renders.
 * - preview: ReactNode (usually ProfilePreviewCard)
 * - headerExtra?: ReactNode
 * - readinessPill?: { label, ready?: boolean }
 * - panelTitle?, panelHint?
 * - saveExtra?: ReactNode (e.g. Publish)
 * - children: active section content
 */
export default function ProfileStudioShell({
  title,
  subtitle,
  sections = [],
  activeSection,
  onSectionChange,
  dirty = false,
  saving = false,
  onSave,
  onDiscard,
  saveLabel,
  hideSave = false,
  showSaveActions = true,
  statusMessage = null,
  statusHint = undefined,
  preview = null,
  headerExtra = null,
  readinessPill = null,
  completenessStrip = null,
  panelTitle = null,
  panelHint = null,
  saveExtra = null,
  children,
}) {
  const { t } = useTranslation();
  // Mobile Preview toggle: swaps the editor for the live preview column.
  const [showPreview, setShowPreview] = useState(false);
  const active = sections.find((s) => s.id === activeSection) || sections[0];
  const groupedSections = groupProfileStudioSections(sections);
  const stripChecks = Array.isArray(completenessStrip?.checks) ? completenessStrip.checks : [];
  const stripDoneCount = typeof completenessStrip?.doneCount === 'number'
    ? completenessStrip.doneCount
    : stripChecks.filter((c) => c.done).length;
  const stripTotal = typeof completenessStrip?.total === 'number'
    ? completenessStrip.total
    : stripChecks.length;
  const stripNext = stripChecks.find((c) => !c.done) || null;
  const stripNextTarget = completenessStrip?.nextTarget ?? stripNext?.target ?? null;
  const stripNextLabel = completenessStrip?.nextLabel ?? stripNext?.label ?? null;
  // Bar fill as a CSS class, not an inline width: the no-new-inline-styles
  // gate (CSP) counts every inline style attribute in src. The 8-check strip maps exactly
  // onto steps 0-8 (0, 13, 25, 38, 50, 63, 75, 88, 100 percent).
  const stripFillStep = stripTotal > 0 ? Math.round((stripDoneCount / stripTotal) * 8) : 0;
  const resolvedSaveLabel = saveLabel
    || (saving ? t('common.saving') : t('common.save'));
  const resolvedStatus = statusMessage != null
    ? statusMessage
    : (dirty ? t('profileStudio.unsaved') : t('profileStudio.savedHint'));
  const resolvedHint = statusHint === undefined
    ? t('profileStudio.saveShortcut')
    : statusHint;

  // One button renderer shared by the flat and grouped nav lists so both
  // stay identical (label, optional count badge, completeness dot).
  const renderNavButtons = (list) => (
    <ul className="ps-nav-list">
      {list.map((s) => (
        <li key={s.id}>
          <button
            type="button"
            className={`ps-nav-btn${s.id === activeSection ? ' active' : ''}`}
            onClick={() => onSectionChange?.(s.id)}
            aria-current={s.id === activeSection ? 'page' : undefined} data-track="ui.8457554ab9.2"
          >
            <span className="ps-nav-label">{s.label}</span>
            <span className="ps-nav-meta">
              {typeof s.count === 'number' ? (
                <span className="ps-nav-count">{s.count}</span>
              ) : null}
              {typeof s.complete === 'boolean' ? (
                <span
                  className={`ps-nav-check${s.complete ? ' on' : ''}`}
                  aria-label={s.complete ? t('profileStudio.complete') : t('profileStudio.incomplete')}
                />
              ) : null}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div className={`ps${showPreview ? ' ps-show-preview' : ''}`}>
      <div className="ps-header">
        <div>
          <p className="ps-kicker">{t('profileStudio.kicker')}</p>
          <h2>{title}</h2>
          {subtitle ? <p className="ps-sub">{subtitle}</p> : null}
        </div>
        <div className="ps-header-extra">
          {readinessPill ? (
            <span className={`ps-pill${readinessPill.ready ? ' ready' : ''}`}>
              {readinessPill.label}
            </span>
          ) : null}
          {headerExtra}
        </div>
      </div>

      {completenessStrip ? (
        <section className="ps-complete-strip" aria-label={t('profileStudio.completenessStrip')}>
          <div className="ps-complete-row">
            <span className="ps-complete-pct">{completenessStrip.pct}%</span>
            <div
              className="ps-complete-bar"
              role="progressbar"
              aria-valuenow={completenessStrip.pct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <i
                className={`ps-complete-fill-${stripFillStep}${completenessStrip.pct === 100 ? ' full' : ''}`}
              />
            </div>
            <span className="ps-complete-count">
              {t('profileStudio.completenessCount', { done: stripDoneCount, total: stripTotal })}
            </span>
          </div>
          <div className="ps-complete-checks">
            {stripChecks.map((c) => (
              <span key={c.label} className={c.done ? 'done' : 'miss'}>
                {c.done ? '✓' : '○'} <b>{c.label}</b>
              </span>
            ))}
          </div>
          <div className="ps-complete-next">
            {stripNextTarget && stripNextLabel ? (
              <button
                type="button"
                className="ps-complete-next-link"
                onClick={() => completenessStrip.onNext?.(stripNextTarget)} data-track="ui.8457554ab9.5"
              >
                {t('profileStudio.nextMissing', { check: String(stripNextLabel).toLowerCase() })}
              </button>
            ) : (
              <span className="ps-complete-done">{t('profileStudio.completeAll')}</span>
            )}
          </div>
        </section>
      ) : null}

      <button
        type="button"
        className="ps-preview-toggle"
        aria-pressed={showPreview}
        onClick={() => setShowPreview((v) => !v)} data-track="ui.8457554ab9.6"
      >
        {showPreview ? t('profileStudio.backToEditing') : t('profileStudio.showPreview')}
      </button>

      <div className="ps-mobile-nav">
        <div className="ps-chips" role="tablist" aria-label={t('profileStudio.sections')}>
          {sections.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={s.id === activeSection}
              className={`ps-chip${s.id === activeSection ? ' active' : ''}`}
              onClick={() => onSectionChange?.(s.id)} data-track="ui.8457554ab9.1"
            >
              {s.label}
            </button>
          ))}
        </div>
        <label className="ps-sr-only" htmlFor="ps-section-select">
          {t('profileStudio.sections')}
        </label>
        <select
          id="ps-section-select"
          className="ps-select"
          value={activeSection}
          onChange={(e) => onSectionChange?.(e.target.value)}
          aria-label={t('profileStudio.sections')}
        >
          {sections.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </select>
      </div>

      <div className="ps-body">
        <nav className="ps-nav" aria-label={t('profileStudio.sections')}>
          {groupedSections.grouped ? (
            groupedSections.groups.map((g) => (
              <div key={g.group || 'ungrouped'}>
                {g.group ? <p className="ps-nav-group">{g.group}</p> : null}
                {renderNavButtons(g.sections)}
              </div>
            ))
          ) : (
            renderNavButtons(sections)
          )}
        </nav>

        <div className="ps-main">
          <div className="ps-panel">
            {(panelTitle || active?.label) ? (
              <h3 className="ps-panel-title">{panelTitle || active?.label}</h3>
            ) : null}
            {panelHint ? <p className="ps-panel-hint">{panelHint}</p> : null}
            {children}
          </div>
        </div>

        <aside className="ps-preview-col">
          <div className="ps-preview-sticky">
            {preview}
          </div>
        </aside>
      </div>

      {!hideSave ? (
        <div className={`ps-savebar${showSaveActions ? '' : ' status-only'}`}>
          <div className="ps-save-copy">
            <p className={`ps-dirty${dirty ? '' : ' clean'}`} aria-live="polite">
              {resolvedStatus}
            </p>
            {resolvedHint ? (
              <p className="ps-save-hint">{resolvedHint}</p>
            ) : null}
          </div>
          {showSaveActions ? (
            <div className="ps-save-actions">
              {saveExtra}
              {dirty && onDiscard ? (
                <button
                  type="button"
                  className="ps-btn ghost"
                  onClick={onDiscard}
                  disabled={saving} data-track="ui.8457554ab9.3"
                >
                  {t('profileStudio.discard')}
                </button>
              ) : null}
              <button
                type="button"
                className="ps-btn primary"
                onClick={onSave}
                disabled={saving || !dirty} data-track="ui.8457554ab9.4"
              >
                {resolvedSaveLabel}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
