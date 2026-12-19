import PrefetchLink from '../PrefetchLink';

// Design system (D-2091): thin primitives over the semantic tokens in
// index.css. Tone primitives carry a verified fg/bg pair per theme;
// pages and all 42 profile templates compose these instead of
// inventing pale-hue classes or per-page shells. Original phase 1:
// .ox-* token classes in index.css. Pages migrate onto components,
// not class strings, as they are touched. No new visual language:
// every variant maps to a class that already ships.

export function Button({ to, variant = 'primary', size = 'sm', className = '', children, ...props }) {
  const classes = `ox-btn ox-btn-${variant} ox-btn-${size} ${className}`.trim();
  if (to) {
    return <PrefetchLink to={to} className={classes} {...props}>{children}</PrefetchLink>;
  }
  return <button type="button" className={classes} {...props} data-track="ui.cf10a0a0e8.1">{children}</button>;
}

export function IconButton({ label, badge = 0, className = '', children, ...props }) {
  return (
    <button
      type="button"
      className={`ox-btn-icon ox-icon-btn ${className}`.trim()}
      aria-label={badge > 0 ? `${label} (${badge})` : label}
      title={label}
      {...props} data-track="ui.cf10a0a0e8.2"
    >
      {children}
      {badge > 0 && <span className="ox-nav-unread ox-icon-btn-badge" aria-hidden="true">{badge > 99 ? '99+' : badge}</span>}
    </button>
  );
}

export function Card({ className = '', children, ...props }) {
  return <section className={`ox-card ${className}`.trim()} {...props}>{children}</section>;
}

export function PageHeader({ eyebrow, title, description, actions }) {
  return (
    <header className="ox-page-header">
      <div>
        {eyebrow ? <p className="ox-page-eyebrow">{eyebrow}</p> : null}
        <h1>{title}</h1>
        {description ? <p className="ox-page-description">{description}</p> : null}
      </div>
      {actions ? <div className="ox-page-header-actions">{actions}</div> : null}
    </header>
  );
}

export function StatTile({ label, value, hint }) {
  return (
    <div className="ox-stat-tile">
      <span className="ox-stat-tile-label">{label}</span>
      <strong className="ox-stat-tile-value">{value}</strong>
      {hint ? <span className="ox-stat-tile-hint">{hint}</span> : null}
    </div>
  );
}

const TONES = ['neutral', 'primary', 'success', 'warning', 'error', 'info', 'violet', 'indigo'];
function toneClass(tone) {
  return `ox-tone-${TONES.includes(tone) ? tone : 'neutral'}`;
}

export function Chip({ tone = 'neutral', active = false, className = '', children, ...props }) {
  if (props.onClick || props.type) {
    const classes = `ox-chip ${toneClass(tone)} ${active ? 'ox-chip-active' : ''} ${className}`.trim();
    return <button type="button" className={classes} aria-pressed={active || undefined} {...props} data-track="ui.cf10a0a0e8.3">{children}</button>;
  }
  return <span className={`ox-chip-static ${toneClass(tone)} ${className}`.trim()} {...props}>{children}</span>;
}

export function Badge({ tone = 'neutral', className = '', children, ...props }) {
  // tone=null: layout only, caller classes carry the template identity.
  const variant = tone == null ? '' : `ox-badge-${tone === 'neutral' ? 'default' : tone}`;
  return <span className={`ox-badge ${variant} ${className}`.trim()} {...props}>{children}</span>;
}

export function StatusPill({ tone = 'neutral', className = '', children, ...props }) {
  return <span className={`ox-status-pill ${toneClass(tone)} ${className}`.trim()} {...props}>{children}</span>;
}

export function Alert({ tone = 'info', className = '', children, ...props }) {
  const role = tone === 'error' || tone === 'warning' ? 'alert' : 'status';
  return <div role={role} className={`ox-alert ${toneClass(tone)} ${className}`.trim()} {...props}>{children}</div>;
}

// Honesty in the shared layer: a section with no real content renders
// nothing, so templates cannot show empty tabs or invented filler.
export function Section({ title, className = '', children, ...props }) {
  if (children == null || children === false || (Array.isArray(children) && children.every((c) => c == null || c === false))) {
    return null;
  }
  return (
    <section className={`ox-template-section ${className}`.trim()} {...props}>
      {title ? <h3 className="ox-template-section-head">{title}</h3> : null}
      {children}
    </section>
  );
}

export function EmptyState({ className = '', children, ...props }) {
  if (!children) return null;
  return <div className={`ox-empty-state ${className}`.trim()} {...props}>{children}</div>;
}
