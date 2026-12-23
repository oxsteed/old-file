import { useState } from 'react';
import { useTranslation } from 'react-i18next';

// Shared single-open accordion for the footer content pages. All sections
// start collapsed; opening one closes the others.
export default function FmAccordion({ sections, ns }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(null);
  return (
    <div className="fm-accordion">
      {sections.map((s) => {
        const isOpen = open === s;
        return (
          <div key={s} className={`fm-acc-item${isOpen ? ' fm-acc-item-open' : ''}`}>
            <button
              type="button"
              className="fm-acc-button"
              aria-expanded={isOpen}
              aria-controls={`fm-acc-${ns}-${s}`}
              onClick={() => setOpen(isOpen ? null : s)}
            >
              <span>{t(`${ns}.${s}Title`)}</span>
              <svg className="fm-acc-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>
            {isOpen ? (
              <div className="fm-acc-body" id={`fm-acc-${ns}-${s}`}>
                <p>{t(`${ns}.${s}Body`)}</p>
                <p>{t(`${ns}.${s}Body2`)}</p>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
