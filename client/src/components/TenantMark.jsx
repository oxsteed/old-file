// Compact tenant mark for navigation controls (footer strip, account
// menu, business switcher): tenant logo, else tenant initial, never
// the OxSteed mark. A broken logo falls back to the initial instead
// of a broken-image glyph. Decorative: the control's own label names
// the tenant. Its own module so startup surfaces (navbar, footer) do
// not pull the full TenantIdentity component into the initial bundle.
import { useState } from 'react';
import './TenantIdentity.css';

export default function TenantMark({ name = null, logoUrl = null, initial = null, className = '' }) {
  const [broken, setBroken] = useState(false);
  const letter = initial || (Array.from(String(name || '').trim())[0] || '').toUpperCase();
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
