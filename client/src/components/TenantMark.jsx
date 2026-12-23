// Compact tenant mark for navigation controls (footer strip, account
// menu, business switcher): tenant logo, else tenant initial, never
// the OxSteed mark. Decorative: the control's own label names the
// tenant. Its own module so startup surfaces (navbar, footer) do not
// pull the full TenantIdentity component into the initial bundle.
import './TenantIdentity.css';

export default function TenantMark({ name = null, logoUrl = null, className = '' }) {
  const letter = (Array.from(String(name || '').trim())[0] || '').toUpperCase();
  if (!letter && !logoUrl) return null;
  const cls = `ti-mark ti-mark--nav${className ? ` ${className}` : ''}`;
  if (!logoUrl) return <span className={`${cls} ti-mark--initial`} aria-hidden="true">{letter}</span>;
  return (
    <img
      className={`${cls} ti-mark--logo`}
      src={logoUrl}
      alt=""
      aria-hidden="true"
      onError={(event) => { event.currentTarget.replaceWith(Object.assign(document.createElement('span'), { className: `${cls} ti-mark--initial`, textContent: letter })); }}
    />
  );
}
