// Tenant identity contract (agreed 2026-12-19): every tenant workspace
// (merchant, runner, inventory, POS, KDS, kiosk, queue, business hub,
// role dashboards, employee portal) leads with the tenant's own identity:
// tenant logo, else tenant initial, never the OxSteed logo in the tenant
// identity slot. Tenant name is the heading; the workspace label
// ("Restaurant operations", "Kitchen", "Inventory", "Point of sale",
// "Employee portal") comes second. OxSteed appears only as the small
// PoweredByOxSteed footer or rail-bottom line. Legitimate OxSteed-staff
// surfaces (admin, logistics operator, support, Verify admin) do not use
// this component; they keep OxSteed branding.
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import OxSteedIcon from './OxSteedIcon';
import './TenantIdentity.css';

const ACCENT_PATTERN = /^#[0-9a-fA-F]{6}$/;

export function tenantInitial(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed) return '';
  return (Array.from(trimmed)[0] || '').toUpperCase();
}

/**
 * @param {{
 *   name?: string|null,
 *   logoUrl?: string|null,
 *   workspaceLabel?: string|null,
 *   fallbackName?: string|null,
 *   accentHex?: string|null,
 *   size?: 'sm'|'md'|'lg'|'xl',
 *   headingLevel?: 1|2|null,
 *   className?: string,
 *   children?: React.ReactNode,
 * }} props
 * headingLevel null renders the name as plain text for headers that
 * already carry the page heading elsewhere. children render as meta
 * lines under the workspace label (place, role, clock, status).
 */
export default function TenantIdentity({
  name = null,
  logoUrl = null,
  workspaceLabel = null,
  fallbackName = null,
  accentHex = null,
  size = 'md',
  headingLevel = 1,
  className = '',
  children = null,
}) {
  const displayName = String(name || '').trim() || String(fallbackName || '').trim() || null;
  const initial = tenantInitial(displayName);
  const accent = ACCENT_PATTERN.test(String(accentHex || '')) ? accentHex : null;
  const Heading = headingLevel === 2 ? 'h2' : headingLevel === 1 ? 'h1' : 'p';
  // Unknown tenant (still loading): no mark, workspace label carries the
  // heading. Never substitute the OxSteed mark for a missing tenant.
  const headingText = displayName || workspaceLabel;
  const showWorkspace = Boolean(displayName && workspaceLabel);

  return (
    <div className={`ti-identity ti-identity--${size}${className ? ` ${className}` : ''}`}>
      {displayName && (logoUrl ? (
        <img className="ti-mark ti-mark--logo" src={logoUrl} alt="" />
      ) : (
        <span
          className="ti-mark ti-mark--initial"
          aria-hidden="true"
          style={accent ? { background: accent, color: '#fff' } : undefined}
        >
          {initial}
        </span>
      ))}
      <div className="ti-text">
        {headingText && (
          <Heading className="ti-name">
            <bdi>{headingText}</bdi>
          </Heading>
        )}
        {showWorkspace && <p className="ti-workspace">{workspaceLabel}</p>}
        {children}
      </div>
    </div>
  );
}

// Compact tenant mark for navigation controls (footer strip, account
// menu, business switcher): tenant logo, else tenant initial, never
// the OxSteed mark. A broken logo falls back to the initial instead
// of a broken-image glyph. Decorative: the control's own label names
// the tenant.
export function TenantMark({ name = null, logoUrl = null, initial = null, className = '' }) {
  const [broken, setBroken] = useState(false);
  const letter = initial || tenantInitial(name);
  if (!letter && !logoUrl) return null;
  if (logoUrl && !broken) {
    return (
      <img
        className={`ti-mark ti-mark--logo ti-mark--nav${className ? ` ${className}` : ''}`}
        src={logoUrl}
        alt=""
        aria-hidden="true"
        onError={() => setBroken(true)}
      />
    );
  }
  return (
    <span className={`ti-mark ti-mark--initial ti-mark--nav${className ? ` ${className}` : ''}`} aria-hidden="true">
      {letter}
    </span>
  );
}

// The only OxSteed branding on a tenant surface: a small footer or
// rail-bottom line with the real OxSteed logo asset.
export function PoweredByOxSteed({ className = '' }) {
  const { t } = useTranslation();
  return (
    <p className={`ti-powered-by${className ? ` ${className}` : ''}`}>
      <OxSteedIcon size={14} />
      <span>{t('tenantIdentity.poweredBy')}</span>
    </p>
  );
}
