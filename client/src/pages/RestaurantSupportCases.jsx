import '../styles/FoodExperience.css';
import './RestaurantSupportExperience.css';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight, LifeBuoy, Receipt, MessageSquare, RefreshCw } from 'lucide-react';
import api from '../api/axios';
import { getFoodOrder, listMyFoodOrders } from '../api/food';
import { useAuth } from '../hooks/useAuth';
import PageMeta from '../components/PageMeta';
import { formatDate } from '../lib/format';
import { createMessageRequestId } from '../lib/messageRequestId';
import { CUSTOMER_RESOLUTIONS, SUPPORT_ISSUES, orderPair, positiveId, supportLabel, supportTitle } from './restaurantSupportPresentation';

const PAGE_LIMIT = 50;
const ORDER_LIMIT = 30;

export default function RestaurantSupportCases() {
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  const { t } = useTranslation();
  if (!user?.id) return <p role="status">{t('common.loading')}</p>;
  // Entire form and read state belong to one authenticated actor and URL.
  // A changed deep link must not inherit an old order, case or draft.
  return <CustomerCases key={JSON.stringify([user.id,searchParams.toString()])}
    userId={user.id} linkedOrder={searchParams.get('orderId') || ''}
    linkedRestaurant={searchParams.get('restaurantId') || ''} />;
}

function CustomerCases({ userId, linkedOrder, linkedRestaurant }) {
  const { t, i18n } = useTranslation();
  const locale = i18n?.resolvedLanguage || i18n?.language;
  const alive = useRef(false);
  const createLock = useRef(false);
  const attempt = useRef(null);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [cases, setCases] = useState([]);
  const [total, setTotal] = useState(null);
  const [offset, setOffset] = useState(0);
  const [caseRead, setCaseRead] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [orders, setOrders] = useState([]);
  const [orderState, setOrderState] = useState('loading');
  const [orderRead, setOrderRead] = useState(0);
  const [deepOrder, setDeepOrder] = useState(null);
  const [deepState, setDeepState] = useState(linkedOrder ? 'loading' : 'none');
  const [subject, setSubject] = useState(linkedOrder || !linkedRestaurant ? 'order' : 'restaurant');
  const [selectedOrder, setSelectedOrder] = useState(linkedOrder);
  const [selectedRestaurant, setSelectedRestaurant] = useState(linkedRestaurant);
  const [manual, setManual] = useState(false);
  const [linkMismatch, setLinkMismatch] = useState(false);
  const [linkedSelection, setLinkedSelection] = useState(Boolean(linkedOrder));
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createdId, setCreatedId] = useState(null);
  const [form, setForm] = useState({ issueType: 'other', requestedResolution: '', description: '' });

  useEffect(() => {
    let current = true;
    setTotal(null); setLoading(true); setLoadError(false);
    api.get('/restaurants/support/cases/my', { timeout: 15000, params: { limit: PAGE_LIMIT, offset } })
      .then(({ data }) => {
        if (!current) return;
        if (!Array.isArray(data?.cases) || !Number.isSafeInteger(Number(data.total)) || data.total == null) throw new Error('Invalid case list');
        if (data.cases.some(record => String(record?.customer_user_id ?? '') !== String(userId) || !positiveId(record.id))) throw new Error('Case list scope mismatch');
        setCases(data.cases); setTotal(Number(data.total));
      }).catch(() => { if (current) setLoadError(true); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [offset, caseRead, userId]);

  useEffect(() => {
    let current = true;
    setOrders([]); setOrderState('loading');
    listMyFoodOrders({ limit: ORDER_LIMIT, offset: 0 }).then((result) => {
      if (!current) return;
      if (!Array.isArray(result?.orders)) throw new Error('Invalid orders');
      if (result.orders.some(order => String(order?.customer_id ?? '') !== String(userId))) throw new Error('Orders scope mismatch');
      setOrders(result.orders.filter(order => orderPair(order)));
      setOrderState('ready');
    }).catch(() => { if (current) setOrderState('error'); });
    return () => { current = false; };
  }, [orderRead,userId]);

  useEffect(() => {
    if (!linkedOrder || orderState === 'loading') return undefined;
    let current = true;
    const expected = positiveId(linkedOrder);
    const requestedRestaurant = linkedRestaurant ? positiveId(linkedRestaurant) : null;
    const finish = (order) => {
      if (!current) return;
      const pair = orderPair(order);
      if (!pair || pair.orderId !== expected || (linkedRestaurant && pair.restaurantId !== requestedRestaurant)) {
        setDeepOrder(null); setDeepState('error'); setLinkMismatch(Boolean(linkedRestaurant));
        return;
      }
      setDeepOrder(order); setDeepState('ready'); setLinkMismatch(false);
    };
    const recent = orders.find(order => orderPair(order)?.orderId === expected);
    if (recent) finish(recent);
    else if (!expected) { setDeepState('error'); setLinkMismatch(Boolean(linkedRestaurant)); }
    else {
      setDeepState('loading');
      getFoodOrder(expected).then(order => {
        // The order detail endpoint also serves authorized staff. Here it
        // must be the current customer's order, not a staff-authorized one.
        if (String(order?.customer_id ?? '') !== String(userId)) throw new Error('Not customer order');
        finish(order);
      }).catch(() => { if (current) { setDeepOrder(null); setDeepState('error'); setLinkMismatch(Boolean(linkedRestaurant)); } });
    }
    return () => { current = false; };
  }, [linkedOrder, linkedRestaurant, userId, orders, orderState]);

  const options = useMemo(() => {
    const rows = [...orders];
    if (deepOrder && !rows.some(row => orderPair(row)?.orderId === orderPair(deepOrder)?.orderId)) rows.unshift(deepOrder);
    return rows;
  }, [orders, deepOrder]);
  const restaurants = useMemo(() => [...new Map(options.map(order => [orderPair(order).restaurantId, order.restaurant_name])).entries()], [options]);
  const chosen = options.find(order => orderPair(order)?.orderId === positiveId(selectedOrder));
  const chosenPair = orderPair(chosen);
  const selectedKnownRestaurant = restaurants.some(([id]) => id === positiveId(selectedRestaurant));
  const isDeepSelection = linkedSelection && linkedOrder && selectedOrder === linkedOrder;
  const pendingLink = subject === 'order' && isDeepSelection && deepState === 'loading' && !manual;
  const subjectPayload = subject === 'order'
    ? manual
      ? (positiveId(selectedOrder) ? { orderId: positiveId(selectedOrder) } : null)
      : chosenPair && !(isDeepSelection && (linkMismatch || deepState !== 'ready')) ? chosenPair : null
    : subject === 'restaurant' && positiveId(selectedRestaurant) && (manual || selectedKnownRestaurant || (linkedRestaurant && selectedRestaurant === linkedRestaurant))
      ? { restaurantId: positiveId(selectedRestaurant) } : null;

  function changeSubject(value) {
    setSubject(value); setManual(false); setSelectedOrder(''); setSelectedRestaurant(''); setCreateError('');
    setLinkMismatch(false); setLinkedSelection(false);
  }

  function changeField(name, value) {
    setForm(current => ({ ...current, [name]: value })); setCreateError('');
  }

  async function create(event) {
    event.preventDefault();
    if (!alive.current || createLock.current) return;
    if (!subjectPayload || !form.description.trim()) { setCreateError(t('restaurantSupport.selectRequired')); return; }
    const payload = {
      ...subjectPayload, issueType: form.issueType,
      ...(form.requestedResolution ? { requestedResolution: form.requestedResolution } : {}),
      description: form.description.trim(),
    };
    const signature = JSON.stringify([userId, payload]);
    if (attempt.current?.signature !== signature) attempt.current = { signature, key: createMessageRequestId() };
    createLock.current = true; setCreating(true); setCreateError(''); setCreatedId(null);
    try {
      const response = await api.post('/restaurants/support/cases', payload, { headers: { 'Idempotency-Key': attempt.current.key } });
      if (!alive.current) return;
      const record = response.data?.case;
      const id = positiveId(record?.id);
      if (!id || String(record?.customer_user_id ?? '') !== String(userId)
        || (payload.orderId ? positiveId(record.order_id) !== payload.orderId : record.order_id != null)
        || (payload.restaurantId && positiveId(record.restaurant_id) !== payload.restaurantId)
        || record.issue_type !== payload.issueType
        || record.description !== payload.description
        || (record.requested_resolution || '') !== (payload.requestedResolution || '')) throw new Error('Case creation unconfirmed');
      setCreatedId(id); attempt.current = null;
      setForm(current => ({ ...current, description: '', requestedResolution: '' }));
      setOffset(0); setCaseRead(read => read + 1);
    } catch {
      if (alive.current) setCreateError(t('restaurantSupport.createFailed'));
    } finally {
      if (alive.current) { setCreating(false); createLock.current = false; }
    }
  }

  const orderLabel = (order) => t('restaurantSupport.orderOption', {
    restaurant: order.restaurant_name || t('support.restaurant'),
    order: order.id,
    date: formatDate(order.created_at, { locale, fallback: t('restaurantSupport.unknown') }),
  });
  const from = total === 0 ? 0 : offset + 1;
  const to = Math.min(offset + cases.length, total ?? 0);

  return (
    <div className="min-h-screen food-experience restaurant-support-experience restaurant-customer-support">
      <PageMeta title={t('restaurantSupport.title')} noIndex />
      <div className="restaurant-customer-support-container mx-auto max-w-6xl px-4 py-8">
        <header className="restaurant-support-intro">
          <div className="restaurant-support-heading-icon"><LifeBuoy aria-hidden="true" /></div>
          <div><h1>{t('restaurantSupport.title')}</h1><p>{t('restaurantSupport.subtitle')}</p></div>
          <Link className="restaurant-support-secondary" to="/orders"><Receipt size={18} aria-hidden="true" />{t('orders.title')}</Link>
        </header>
        <div className="restaurant-support-queue-layout">
          <section className="restaurant-support-panel">
            <h2>{t('restaurantSupport.createTitle')}</h2>
            <p className="restaurant-support-muted">{t('restaurantSupport.createIntro')}</p>
            {createError && <p role="alert" className="restaurant-support-error">{createError}</p>}
            {createdId && <p role="status" className="restaurant-support-success">{t('restaurantSupport.created')} <Link to={`/restaurants/support/cases/${createdId}`}>{t('restaurantSupport.viewCase')}</Link></p>}
            <form onSubmit={create} className="restaurant-support-form">
              <fieldset disabled={creating} className="restaurant-support-fieldset">
                <legend>{t('restaurantSupport.subject')}</legend>
                <div className="restaurant-support-choice">
                  {['order', 'restaurant'].map(value => <label key={value}>
                    <input type="radio" name="subject" checked={subject === value} onChange={() => changeSubject(value)} />
                    {t(`restaurantSupport.subject_${value}`)}
                  </label>)}
                </div>
                {subject && <>
                  {orderState === 'loading' && <p role="status" className="restaurant-support-muted">{t('restaurantSupport.ordersLoading')}</p>}
                  {orderState === 'error' && <div role="alert" className="restaurant-support-inline-notice"><span>{t('restaurantSupport.ordersFailed')}</span><button type="button" className="restaurant-support-secondary" onClick={() => setOrderRead(read => read + 1)}><RefreshCw size={16} aria-hidden="true" />{t('common.retry')}</button></div>}
                  {subject === 'order' && pendingLink && <p role="status">{t('restaurantSupport.orderChecking')}</p>}
                  {subject === 'order' && isDeepSelection && deepState === 'error' && !manual && <p role="alert" className="restaurant-support-error">{t('restaurantSupport.linkUnavailable')}</p>}
                  {!manual ? <>
                    {subject === 'order' ? <label className="restaurant-support-field">{t('restaurantSupport.recentOrders')}
                      <select aria-label={t('restaurantSupport.recentOrders')} value={chosen ? String(chosen.id) : ''} onChange={event => { setSelectedOrder(event.target.value); setLinkedSelection(false); setLinkMismatch(false); setCreateError(''); }}>
                        <option value="">{t('restaurantSupport.chooseOrder')}</option>
                        {options.map(order => <option key={order.id} value={String(order.id)}>{orderLabel(order)}</option>)}
                      </select>
                    </label> : <label className="restaurant-support-field">{t('restaurantSupport.recentRestaurants')}
                      <select aria-label={t('restaurantSupport.recentRestaurants')} value={selectedRestaurant} onChange={event => { setSelectedRestaurant(event.target.value); setCreateError(''); }}>
                        <option value="">{t('restaurantSupport.chooseRestaurant')}</option>
                        {restaurants.map(([id, name]) => <option key={id} value={String(id)}>{name || t('restaurantSupport.restaurantReference', { id })}</option>)}
                        {linkedRestaurant && positiveId(linkedRestaurant) && !restaurants.some(([id]) => id === positiveId(linkedRestaurant)) && <option value={linkedRestaurant}>{t('restaurantSupport.restaurantReference', { id: linkedRestaurant })}</option>}
                      </select>
                    </label>}
                    {orderState === 'ready' && !options.length && <p className="restaurant-support-muted">{t('restaurantSupport.noRecentOrders')}</p>}
                    {subject === 'order' && chosenPair && subjectPayload && <p className="restaurant-support-order-preview">{orderLabel(chosen)}</p>}
                    <button type="button" className="restaurant-support-secondary" onClick={() => { setManual(true); setLinkedSelection(false); setCreateError(''); if (linkMismatch) setSelectedOrder(''); }}>{t('restaurantSupport.enterReference')}</button>
                  </> : <>
                    <label className="restaurant-support-field">{t(subject === 'order' ? 'restaurantSupport.orderId' : 'restaurantSupport.restaurantId')}
                      <input value={subject === 'order' ? selectedOrder : selectedRestaurant} inputMode="numeric" onChange={event => { (subject === 'order' ? setSelectedOrder : setSelectedRestaurant)(event.target.value); setCreateError(''); }} />
                    </label>
                    <p className="restaurant-support-muted">{t(subject === 'order' ? 'restaurantSupport.manualOrderHelp' : 'restaurantSupport.manualRestaurantHelp')}</p>
                    <button type="button" className="restaurant-support-secondary" onClick={() => { setManual(false); setCreateError(''); }}>{t('restaurantSupport.backToRecent')}</button>
                  </>}
                </>}
                <div className="restaurant-support-form-grid">
                  <label className="restaurant-support-field">{t('restaurantSupport.issueType')}
                    <select aria-label={t('restaurantSupport.issueType')} value={form.issueType} onChange={e => changeField('issueType', e.target.value)}>{SUPPORT_ISSUES.map(value => <option key={value} value={value}>{supportLabel(t, 'issue', value)}</option>)}</select>
                  </label>
                  <label className="restaurant-support-field">{t('restaurantSupport.requestedResolution')}
                    <select aria-label={t('restaurantSupport.requestedResolution')} value={form.requestedResolution} onChange={e => changeField('requestedResolution', e.target.value)}>{CUSTOMER_RESOLUTIONS.map(value => <option key={value || 'none'} value={value}>{value ? supportLabel(t, 'resolution', value) : t('restaurantSupport.noPreference')}</option>)}</select>
                  </label>
                </div>
                <label className="restaurant-support-field">{t('restaurantSupport.description')}
                  <textarea value={form.description} onChange={e => changeField('description', e.target.value)} rows={5} maxLength={5000} required />
                </label>
                <button type="submit" disabled={creating || !subjectPayload || !form.description.trim()} className="restaurant-support-primary bg-solid-orange">{creating ? t('common.saving') : t('restaurantSupport.create')}</button>
              </fieldset>
            </form>
          </section>
          <section className="restaurant-support-panel restaurant-support-list" aria-busy={loading}>
            <div className="restaurant-support-section-title"><h2>{t('restaurantSupport.myCases')}</h2>{total != null && <span className="restaurant-support-count">{new Intl.NumberFormat(locale).format(total)}</span>}</div>
            {loading && <div role="status" className="restaurant-support-loading"><p>{t('common.loading')}</p><div aria-hidden="true" /><div aria-hidden="true" /></div>}
            {loadError && !loading && <div role="alert" className="restaurant-support-inline-notice"><p>{t('restaurantSupport.loadFailed')}</p><button type="button" onClick={() => setCaseRead(read => read + 1)} className="restaurant-support-secondary">{t('common.retry')}</button></div>}
            {!loading && !loadError && !cases.length && <div className="restaurant-support-empty"><MessageSquare size={32} aria-hidden="true" /><strong>{t('restaurantSupport.empty')}</strong><p>{t('restaurantSupport.emptyHelp')}</p></div>}
            {!loading && !loadError && cases.map(record => <Link key={record.id} to={`/restaurants/support/cases/${record.id}`} className="restaurant-support-record">
              <div className="restaurant-support-record-main">
                <span className="restaurant-support-muted">{record.public_case_number || `#${record.id}`}</span>
                <strong>{supportTitle(t, record)}</strong>
                {record.restaurant_name && <span>{record.restaurant_name}</span>}
                <span className="restaurant-support-muted">{formatDate(record.created_at, { locale, fallback: t('restaurantSupport.unknown') })}</span>
              </div>
              <div className="restaurant-support-record-end"><span className="restaurant-support-status" data-case-status={record.status}>{supportLabel(t,'status',record.status)}</span><ChevronRight aria-hidden="true" size={18} /></div>
            </Link>)}
            {!loading && !loadError && total > 0 && <div className="restaurant-support-pager">
              <span>{t('restaurantSupport.showing',{from,to,total})}</span>
              <div><button type="button" disabled={offset===0} onClick={() => setOffset(Math.max(0,offset-PAGE_LIMIT))} className="restaurant-support-secondary">{t('restaurantSupport.previousPage')}</button>
              <button type="button" disabled={offset+PAGE_LIMIT>=total} onClick={() => setOffset(offset+PAGE_LIMIT)} className="restaurant-support-secondary">{t('restaurantSupport.nextPage')}</button></div>
            </div>}
          </section>
        </div>
      </div>
    </div>
  );
}
