import React from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Minus, Plus, Trash2, Undo2 } from 'lucide-react';
import OxSteedIcon from '../OxSteedIcon';
import './WorkList.css';

/**
 * Shared work-list + decision-rail pattern (D-3197).
 *
 * One long-term surface for every list a person reviews and decides on:
 * parts lists first, then quote/food/rental/supplier-PO/logistics/admin
 * queues/onboarding/Learn/Local Economy where the row facts are truthful.
 * Callers supply only facts they actually know: a row field that is
 * absent renders nothing, and a rail total that is unknown renders as
 * unknown, never as zero. Bespoke list+rail copies delete into this.
 *
 * Row: { id, imageUrl, title, statusLabel, statusTone, note,
 *        requiredLabel, supplierLabel, contextLabel, approvalLabel,
 *        stockLabel, quantity, unitLabel, lineLabel, editable }
 * Rail: { lines: [{ label, value, unknown }], note,
 *         primary: { label, onClick, disabled, loading },
 *         secondary: { label, onClick, disabled },
 *         quiet: { label, onClick, disabled } }
 */
export default function WorkList({
  title,
  subtitle = null,
  rows = [],
  emptyLabel = null,
  onQuantity = null,
  onRemove = null,
  removedLabel = null,
  onUndoRemove = null,
  mutating = false,
  density = 'consumer',
  hideHead = false,
  rail = null,
  children = null,
}) {
  const { t } = useTranslation();
  return (
    <section className={`work-list ox-density-${density}`} aria-label={title}>
      {!hideHead && (
      <header className="work-list__head">
        <OxSteedIcon size={22} />
        <div className="work-list__head-text">
          <h3>{title}</h3>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
      </header>
      )}
      <div className="work-list__layout">
        <div className="work-list__main">
          {rows.length === 0 ? (
            <p className="work-list__empty">{emptyLabel || t('workList.empty')}</p>
          ) : (
            <ul className="work-list__rows">
              {rows.map((row) => (
                <li key={row.id} className="work-list__row">
                  {row.imageUrl ? (
                    <img src={row.imageUrl} alt="" className="work-list__thumb" loading="lazy" />
                  ) : (
                    <span className="work-list__thumb work-list__thumb--empty" aria-hidden="true">{String(row.title || '?').trim().charAt(0).toUpperCase()}</span>
                  )}
                  <div className="work-list__row-main">
                    <div className="work-list__row-title">
                      <strong>{row.title}</strong>
                      {row.statusLabel ? (
                        <span className={`work-list__status work-list__status--${row.statusTone || 'neutral'}`}>
                          {row.statusLabel}
                        </span>
                      ) : null}
                      {row.requiredLabel ? (
                        <span className="work-list__required">{row.requiredLabel}</span>
                      ) : null}
                    </div>
                    {row.note ? <p className="work-list__note">{row.note}</p> : null}
                    <div className="work-list__facts">
                      {row.supplierLabel ? <span>{row.supplierLabel}</span> : null}
                      {row.stockLabel ? <span>{row.stockLabel}</span> : null}
                      {row.contextLabel ? <span>{row.contextLabel}</span> : null}
                      {row.approvalLabel ? <span>{row.approvalLabel}</span> : null}
                    </div>
                    <div className="work-list__row-foot">
                      {row.unitLabel ? (
                        <span className="work-list__unit">
                          {row.unitLabel}
                          {row.quantity != null ? ` ${t('workList.each')}` : ''}
                        </span>
                      ) : null}
                      {row.lineLabel ? <strong className="work-list__line">{row.lineLabel}</strong> : null}
                    </div>
                  </div>
                  <div className="work-list__row-actions">
                    {onQuantity && row.quantity != null && row.editable !== false ? (
                      <div className="work-list__stepper">
                        <button
                          type="button"
                          onClick={() => onQuantity(row, -1)}
                          disabled={mutating || row.mutating}
                          aria-label={`${t('workList.decrease')}: ${row.title}`}
                          data-track-private
                        >
                          <Minus className="w-4 h-4" aria-hidden />
                        </button>
                        <span aria-live="polite">{row.quantity}</span>
                        <button
                          type="button"
                          onClick={() => onQuantity(row, 1)}
                          disabled={mutating || row.mutating}
                          aria-label={`${t('workList.increase')}: ${row.title}`}
                          data-track-private
                        >
                          <Plus className="w-4 h-4" aria-hidden />
                        </button>
                      </div>
                    ) : null}
                    {onRemove && row.editable !== false ? (
                      <button
                        type="button"
                        className="work-list__remove"
                        onClick={() => onRemove(row)}
                        disabled={mutating || row.mutating}
                        aria-label={`${t('workList.remove')}: ${row.title}`}
                        data-track-private
                      >
                        <Trash2 className="w-4 h-4" aria-hidden />
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {removedLabel && onUndoRemove ? (
            <p className="work-list__undo" role="status">
              <span>{removedLabel}</span>
              <button type="button" onClick={onUndoRemove} data-track-private>
                <Undo2 className="w-4 h-4" aria-hidden /> {t('workList.undo')}
              </button>
            </p>
          ) : null}
          {children}
        </div>
        {rail ? (
          <aside className="work-list__rail" aria-label={t('workList.summary')}>
            <dl className="work-list__totals">
              {(rail.lines || []).map((line) => (
                <div key={line.label} className={line.emphasis ? 'is-emphasis' : ''}>
                  <dt>{line.label}</dt>
                  <dd>{line.unknown ? t('workList.unknown') : line.value}</dd>
                </div>
              ))}
            </dl>
            {rail.note ? <p className="work-list__rail-note">{rail.note}</p> : null}
            {rail.primary ? (
              <button
                type="button"
                className="work-list__primary"
                onClick={rail.primary.onClick}
                disabled={rail.primary.disabled || rail.primary.loading}
                data-track-private
              >
                {rail.primary.loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden /> : null}
                {rail.primary.label}
              </button>
            ) : null}
            {rail.secondary ? (
              <button
                type="button"
                className="work-list__secondary"
                onClick={rail.secondary.onClick}
                disabled={rail.secondary.disabled}
                data-track-private
              >
                {rail.secondary.label}
              </button>
            ) : null}
            {rail.quiet ? (
              <button
                type="button"
                className="work-list__quiet"
                onClick={rail.quiet.onClick}
                disabled={rail.quiet.disabled}
                data-track-private
              >
                {rail.quiet.label}
              </button>
            ) : null}
          </aside>
        ) : null}
      </div>
    </section>
  );
}
