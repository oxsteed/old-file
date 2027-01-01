import React, { lazy, Suspense, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../../hooks/useAuth';
import { currentAuthEpoch } from '../../../api/authSessionEpoch';
import { pricingWorkspaceText, PRICING_WORKSPACE_TABS } from './pricing/pricingWorkspaceText';

const panels = {
  general: lazy(() => import('./pricing/GeneralPricingPanel')),
  mail: lazy(() => import('./pricing/MailPricingPanel')),
  hub: lazy(() => import('./pricing/HubPricingPanel')),
  marketplace: lazy(() => import('./pricing/MarketplacePricingPanel')),
  credit: lazy(() => import('./pricing/CreditPricingPanel')),
  pilot: lazy(() => import('./pricing/PilotPlanningPanel')),
  operational: lazy(() => import('./pricing/OperationalPricingPanel')),
  related: lazy(() => import('./pricing/OtherPricingControlsPanel')),
};

// The tabs are navigation, not a second price book. Every mounted panel
// reads/writes its own canonical rule, draft, and quote APIs. Never mount
// private domain readers until selected.
function PricingWorkspace() {
  const { i18n } = useTranslation();
  const text = pricingWorkspaceText(i18n.resolvedLanguage || i18n.language);
  const [active, setActive] = useState('general');
  const tabRefs = useRef({});
  const rtl = i18n.dir() === 'rtl';
  const Panel = panels[active];
  const choose = (id, focus = false) => {
    setActive(id);
    if (focus) tabRefs.current[id]?.focus();
  };
  const onKeyDown = (event, id) => {
    const index = PRICING_WORKSPACE_TABS.indexOf(id);
    let next;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = PRICING_WORKSPACE_TABS.length - 1;
    else if (event.key === 'ArrowRight') next = (index + (rtl ? -1 : 1) + PRICING_WORKSPACE_TABS.length) % PRICING_WORKSPACE_TABS.length;
    else if (event.key === 'ArrowLeft') next = (index + (rtl ? 1 : -1) + PRICING_WORKSPACE_TABS.length) % PRICING_WORKSPACE_TABS.length;
    else return;
    event.preventDefault();
    choose(PRICING_WORKSPACE_TABS[next], true);
  };
  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-white">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-6">
        <h1 className="text-2xl font-bold">{text.title}</h1>
        <p className="text-sm text-fg-gray dark:text-gray-400 mt-2 mb-4">{text.note}</p>
        <div role="tablist" aria-label={text.title} className="flex flex-wrap gap-2 border-b border-gray-300 dark:border-gray-700 pb-2">
          {PRICING_WORKSPACE_TABS.map(id => (
            <button key={id} ref={node=>{tabRefs.current[id]=node;}} id={'pricing-tab-'+id}
              type="button" role="tab" aria-selected={active===id}
              aria-controls={'pricing-panel-'+id} tabIndex={active===id?0:-1}
              onClick={()=>choose(id)} onKeyDown={e=>onKeyDown(e,id)} data-track-private
              className={'rounded px-4 py-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 '+(active===id?'bg-solid-orange text-on-solid':'border border-gray-300 dark:border-gray-700')}>
              {text.tabs[id]}
            </button>
          ))}
        </div>
      </div>
      {PRICING_WORKSPACE_TABS.map(id => (
        <section key={id} id={'pricing-panel-'+id} role="tabpanel" aria-labelledby={'pricing-tab-'+id}
          hidden={active!==id} className="max-w-6xl mx-auto px-4 sm:px-6 py-4">
          {active===id && <Suspense fallback={<p role="status">{text.loading}</p>}><Panel /></Suspense>}
        </section>
      ))}
    </main>
  );
}

export default function PricingConfig() {
  const { user, loading, verificationUnavailable } = useAuth();
  if (loading || verificationUnavailable || !user?.id || user.role!=='super_admin') return null;
  // Close private drafts, selection and pending previews across actor/mode
  // transitions, even when the routed admin page itself stays mounted.
  return <PricingWorkspace key={JSON.stringify([user.id,user.role,currentAuthEpoch()])} />;
}
