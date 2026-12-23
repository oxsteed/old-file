// Shared UI primitives used by HelperDashboard and EditProfileTab.

export const ProgressBar = ({ pct, color = 'bg-orange-500' }) => (
  <div className="w-full h-1.5 bg-surf-gray-800 rounded-full overflow-hidden">
    <div className={`h-full rounded-full transition-all duration-700 ${color}`} style={{ width: `${Math.min(pct, 100)}%` }} />
  </div>
);

export const Card = ({ children, className = '' }) => (
  <div className={`bg-surf-gray-900/60 border border-line-gray-700/70 rounded-2xl p-5 ${className}`}>{children}</div>
);

// icon and right are optional - omitting them renders a plain title header.
export const CardHeader = ({ icon: Ic, title, right }) => (
  <div className="flex items-center justify-between mb-4">
    <div className="flex items-center gap-2.5">
      {Ic && <Ic size={18} cls="text-fg-orange-muted" />}
      <h3 className="font-semibold text-fg-white text-sm">{title}</h3>
    </div>
    {right}
  </div>
);

export const Btn = ({ children, onClick, variant = 'primary', className = '', ...r }) => {
  const v = {
    primary: 'bg-solid-orange hover:bg-solid-orange-hover text-on-solid',
    secondary: 'bg-surf-gray-800 hover:bg-surf-gray-700 text-fg-gray',
    danger: 'bg-red-500/20 hover:bg-red-500/30 text-fg-red-muted',
  };
  return (
    <button onClick={onClick} className={`text-xs font-semibold px-4 py-2 rounded-lg transition disabled:opacity-85 ${v[variant]} ${className}`} {...r} data-track="ui.fc437cd48c.1">
      {children}
    </button>
  );
};

export const Input = ({ label, ...r }) => (
  <div>
    {label && <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1.5">{label}</label>}
    <input className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none transition" {...r} />
  </div>
);

export const Textarea = ({ label, ...r }) => (
  <div>
    {label && <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1.5">{label}</label>}
    <textarea className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-sm text-fg-white placeholder:text-fg-gray-muted focus:border-line-orange-500 focus:outline-none transition resize-none" {...r} />
  </div>
);

export const Select = ({ label, children, ...r }) => (
  <div>
    {label && <label className="block text-[10px] uppercase tracking-widest font-semibold text-fg-gray-muted mb-1.5">{label}</label>}
    <select className="w-full bg-surf-gray-800 border border-line-gray-700 rounded-lg px-3 py-2 text-sm text-fg-white focus:border-line-orange-500 focus:outline-none transition" {...r}>{children}</select>
  </div>
);
