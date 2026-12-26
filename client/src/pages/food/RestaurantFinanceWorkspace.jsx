import React, { useCallback, useId, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CreditCard, Landmark, Receipt, WalletCards, Coins, Lock, Activity, ArrowUpRight } from 'lucide-react';
import { formatFoodMoney } from '../../api/food';
import RestaurantPayoutsPanel, { RestaurantWalletPayoutsPanel } from './RestaurantPayoutsPanel';
import RestaurantTopupEligibilityPanel from './RestaurantTopupEligibilityPanel';
import RestaurantCreditManager from './RestaurantCreditManager';
import OxsteedCreditPartnerManager from './OxsteedCreditPartnerManager';
import '../../styles/FoodExperience.css';
import '../../styles/FoodFinanceExperience.css';
import './RestaurantFinanceWorkspace.css';

export default function RestaurantFinanceWorkspace({ restaurant, canManagePayouts, canReadPayouts, canManageCredit }) {
  const { t, i18n } = useTranslation('common');
  const id = useId();
  // G-18: managers read payouts (balance, history, draft) but only owners
  // manage the bank connection. The wallet card follows the read gate.
  const canSeePayouts = canReadPayouts ?? canManagePayouts;
  const sections = [
    ...(canManagePayouts || canSeePayouts ? [{ key: 'bank', icon: Landmark }] : []),
    ...(canManagePayouts ? [{ key: 'topups', icon: CreditCard }] : []),
    ...(canManageCredit ? [{ key: 'credit', icon: WalletCards }, { key: 'activity', icon: Receipt }] : []),
  ];
  const [selected, setSelected] = useState(null);
  const current = sections.some(section => section.key === selected) ? selected : sections[0]?.key;
  const tabRefs = useRef({});
  const [wallet, setWallet] = useState(null);
  const [reserve, setReserve] = useState(null);
  const [exposure, setExposure] = useState(null);
  const [payable, setPayable] = useState(null);
  const acceptWallet = useCallback(value => setWallet(value), []);
  const acceptReserve = useCallback(value => setReserve(value), []);
  const acceptExposure = useCallback(value => setExposure(value), []);
  const acceptPayable = useCallback(value => setPayable(value), []);
  const changeTab = (key, focus=false) => {
    setSelected(key);
    if (focus) requestAnimationFrame(()=>tabRefs.current[key]?.focus());
  };
  const onTabKey = (event, key) => {
    const index = sections.findIndex(section=>section.key===key);
    const rtl = i18n.dir() === 'rtl';
    let next;
    if (event.key==='Home') next=0;
    else if(event.key==='End') next=sections.length-1;
    else if(event.key==='ArrowRight') next=(index+(rtl?-1:1)+sections.length)%sections.length;
    else if(event.key==='ArrowLeft') next=(index+(rtl?1:-1)+sections.length)%sections.length;
    else return;
    event.preventDefault();
    changeTab(sections[next].key,true);
  };
  const metrics = [
    ...(canSeePayouts ? [{ key:'wallet', value:wallet, icon:Coins }] : []),
    ...(canManageCredit ? [
      {key:'reserve',value:reserve,icon:Lock},
      {key:'exposure',value:exposure,icon:Activity},
      {key:'payable',value:payable,icon:Receipt}
    ] : [])
  ];
  // Every metric is one scoped server read that the existing child panel
  // already performs. No sums, conversions or invented reserve/hold amounts.
  const metricValue = (snapshot) => snapshot?.status === 'ready' &&
    Number.isSafeInteger(snapshot.amountCents) && snapshot.currencyCode
    ? formatFoodMoney(snapshot.amountCents,snapshot.currencyCode) : '—';
  return (
    <div className="food-experience food-experience--finance fd-finance fd-merchant-finance">
      <header className="fd-finance-heading">
        <div><p className="fd-finance-eyebrow">{restaurant.display_name || restaurant.name || t('merchantFinance.eyebrow')}{restaurant.currency_code && <> · <bdi>{restaurant.currency_code}</bdi></>}</p><h2>{t('merchantFinanceRedesign.title')}</h2><p>{t('merchantFinance.description')}</p></div>
        <Link className="fd-btn fd-btn-secondary" to={`/statements?statementRecord=restaurantSettlement&accountId=${encodeURIComponent(restaurant.id)}`}><Receipt size={18} aria-hidden="true" />{t('merchantFinance.statements')}<ArrowUpRight size={16} aria-hidden="true"/></Link>
      </header>
      {metrics.length > 0 && <section className="food-finance-summary fd-finance-metrics" aria-label={t('merchantFinanceRedesign.summary')}>
        {metrics.map(({key,value,icon:Icon})=><div className="food-finance-metric" key={key}>
          <p className="food-finance-metric-label"><Icon size={19} aria-hidden="true"/>{t(`merchantFinanceRedesign.${key}`)}</p>
          <strong className="food-finance-amount"><bdi>{metricValue(value)}</bdi></strong>
          <p className="food-finance-muted">{value?.status === 'ready' && metricValue(value)!=='—' ? value.currencyCode : t(value?.status==='not_applicable' ? 'merchantFinanceRedesign.notApplicable' : !value || value.status==='loading' ? 'merchantFinanceRedesign.loading' : 'merchantFinanceRedesign.unknown')}</p>
        </div>)}
      </section>}
      <div role="tablist" className="fd-finance-tabs" aria-label={t('merchantFinance.navigation')}>
        {sections.map(({key,icon:Icon})=><button key={key} ref={node=>{tabRefs.current[key]=node;}} id={`${id}-tab-${key}`} role="tab" type="button" aria-selected={current===key} aria-controls={`${id}-${key}`} tabIndex={current===key?0:-1} onClick={()=>changeTab(key)} onKeyDown={event=>onTabKey(event,key)} data-track="ui.ac20c86b33.1"><Icon size={18} aria-hidden="true"/>{t(`merchantFinance.${key}`)}</button>)}
      </div>
      <div className="fd-finance-layout">
        <div className="fd-finance-main">
          {(canManagePayouts || canSeePayouts) && <section id={`${id}-bank`} role="tabpanel" aria-labelledby={`${id}-tab-bank`} hidden={current!=='bank'} className="fd-finance-tabpanel">
            {canSeePayouts && <div className="fd-finance-card fd-finance-wallet-card"><RestaurantWalletPayoutsPanel restaurantId={restaurant.id} isOwner={canManagePayouts} onFinanceSnapshot={acceptWallet}/></div>}
            {canManagePayouts && <div className="fd-finance-card"><RestaurantPayoutsPanel restaurant={restaurant} /></div>}
          </section>}
          {canManagePayouts && <section id={`${id}-topups`} role="tabpanel" aria-labelledby={`${id}-tab-topups`} hidden={current!=='topups'} className="fd-finance-card"><RestaurantTopupEligibilityPanel restaurant={restaurant} onGoToPayouts={()=>changeTab('bank',true)}/></section>}
          {canManageCredit && <section id={`${id}-credit`} role="tabpanel" aria-labelledby={`${id}-tab-credit`} hidden={current!=='credit'} className="fd-finance-card"><RestaurantCreditManager restaurant={restaurant} onReserveSnapshot={acceptReserve} onExposureSnapshot={acceptExposure}/></section>}
          {canManageCredit && <section id={`${id}-activity`} role="tabpanel" aria-labelledby={`${id}-tab-activity`} hidden={current!=='activity'} className="fd-finance-card"><OxsteedCreditPartnerManager restaurant={restaurant} onFinanceSnapshot={acceptPayable}/></section>}
        </div>
        {sections.length > 0 && <aside className="fd-finance-side">
          <section className="food-finance-panel"><h3><Lock size={20} aria-hidden="true"/>{t('merchantFinanceRedesign.notes')}</h3>
            {canSeePayouts && <p>{t('merchantFinance.walletHint')}</p>}{canManageCredit && <p>{t('merchantFinance.reserveHint')}</p>}
          </section>
          <section className="food-finance-panel"><h3><Receipt size={20} aria-hidden="true"/>{t('merchantFinanceRedesign.related')}</h3>
            <Link to={`/statements?statementRecord=restaurantSettlement&accountId=${encodeURIComponent(restaurant.id)}`}>{t('merchantFinance.statements')}<ArrowUpRight size={16} aria-hidden="true"/></Link>
            {canManageCredit && <Link to={`/restaurants/${encodeURIComponent(restaurant.id)}/credit-reconciliation`}>{t('merchantFinanceRedesign.reconciliation')}<ArrowUpRight size={16} aria-hidden="true"/></Link>}
          </section>
        </aside>}
      </div>
    </div>
  );
}
