import React from 'react';
import '../../../styles/SectorOperationsWorkspace.css';

// Shared visual primitives for the six mounted sector rooms. These only
// present data/forms; sector-specific operations, currencies and permissions
// remain in their original components.
export function Card({ label, value, hint }) {
  return <div className="bh-sector-metric">
    <p className="bh-sector-metric-label">{label}</p>
    <p className="bh-sector-metric-value">{value}</p>
    {hint ? <p className="bh-sector-metric-hint">{hint}</p> : null}
  </div>;
}

export function Section({ title, subtitle, actions, children }) {
  return <section className="bh-sector-panel">
    <header className="bh-sector-panel-header">
      <div><h3>{title}</h3>{subtitle ? <p>{subtitle}</p> : null}</div>
      {actions ? <div className="bh-sector-panel-actions">{actions}</div> : null}
    </header>
    {children}
  </section>;
}

export function Input({ label, children, wide = false }) {
  return <label className={`bh-sector-field ${wide ? 'md:col-span-2' : ''}`}>
    <span>{label}</span>{children}
  </label>;
}
export function TextInput({ className = '', ...props }) {
  return <input {...props} className={`bh-sector-control ${className}`} />;
}
export function TextArea({ className = '', ...props }) {
  return <textarea {...props} className={`bh-sector-control ${className}`} />;
}
export function Select({ className = '', ...props }) {
  return <select {...props} className={`bh-sector-control ${className}`} />;
}
export function SectorEmpty({ children }) {
  return <p className="bh-sector-empty">{children}</p>;
}
export const EMPTY_SECTOR_SETTINGS = Object.freeze({});
