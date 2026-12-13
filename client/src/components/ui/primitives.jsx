import PrefetchLink from '../PrefetchLink';

// Design system phase 1 (D-2091): thin primitives over the existing
// .ox-* token classes in index.css. Pages migrate onto components,
// not class strings, as they are touched. No new visual language:
// every variant maps to a class that already ships.

export function Button({ to, variant = 'primary', size = 'sm', className = '', children, ...props }) {
  const classes = `ox-btn ox-btn-${variant} ox-btn-${size} ${className}`.trim();
  if (to) {
    return <PrefetchLink to={to} className={classes} {...props}>{children}</PrefetchLink>;
  }
  return <button type="button" className={classes} {...props}>{children}</button>;
}

export function IconButton({ label, badge = 0, className = '', children, ...props }) {
  return (
    <button
      type="button"
      className={`ox-btn-icon ox-icon-btn ${className}`.trim()}
      aria-label={badge > 0 ? `${label} (${badge})` : label}
      title={label}
      {...props}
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
