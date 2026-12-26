import useAppResume from '../hooks/useAppResume';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  CheckCircle2,
  Clock3,
  Receipt,
  RefreshCw,
  RotateCcw,
  ShoppingBag,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { listMyFoodOrders } from '../api/food';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import OrderErrorBoundary from '../components/OrderErrorBoundary';
import './OrderHistoryPage.css';
import '../styles/FoodExperience.css';
import './FoodOrderJourney.css';
import { formatMinorUnits } from './food/foodShared';
import TenantIdentity from '../components/TenantIdentity';

const COMPLETED_ORDER_STATUSES = new Set(['completed', 'delivered', 'picked_up']);
const CANCELLED_ORDER_STATUSES = new Set(['cancelled', 'refunded', 'rejected']);


function formatDate(value, language, fallback) {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleDateString(language || undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function statusLabel(status, t) {
  const key = String(status || 'pending').toLowerCase();
  return t(`orders.statusLabels.${key}`, {
    defaultValue: key.replace(/_/g, ' ').replace(/^\w/, (char) => char.toUpperCase()),
  });
}

function matchesOrderFilter(order, filter) {
  const status = String(order.status || '').toLowerCase();
  if (filter === 'all') return true;
  if (filter === 'completed') return COMPLETED_ORDER_STATUSES.has(status);
  if (filter === 'cancelled') return CANCELLED_ORDER_STATUSES.has(status);
  if (filter === 'active') return !COMPLETED_ORDER_STATUSES.has(status) && !CANCELLED_ORDER_STATUSES.has(status);
  return status === filter;
}

function itemCount(order) {
  return (order.items || []).reduce((total, item) => total + Number(item.quantity || 0), 0);
}

export default function OrderHistoryPage() {
  const {user}=useAuth();
  return (
    <OrderErrorBoundary componentNameKey="orderErrorBoundary.componentNames.orderHistory">
      <OrderHistoryPageContent key={user?.id || 'guest'} />
    </OrderErrorBoundary>
  );
}

function OrderHistoryPageContent() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [serverStats, setServerStats] = useState(null);
  const [loadedKey,setLoadedKey]=useState(null);
  const requestSeq=useRef(0);
  const queryKey=JSON.stringify([page,filter]);
  const currentKey=useRef(queryKey);currentKey.current=queryKey;
  const PAGE_SIZE = 30;

  useEffect(() => {
    loadOrders();
    return () => { ++requestSeq.current; };
  }, [page, filter]);

  const loadOrders = async () => {
    const seq=++requestSeq.current;
    const current=()=>seq===requestSeq.current&&currentKey.current===queryKey;
    try {
      setLoading(true);
      setError(null);
      const result = await listMyFoodOrders({
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
        status: filter === 'all' ? undefined : filter,
      });
      if(!current())return;
      if(!Array.isArray(result?.orders)||!Number.isSafeInteger(result?.total)||result.total<0)throw Error('Order history unavailable');
      setOrders(result.orders);
      setTotal(result.total);
      setServerStats(result.stats || null);
      setLoadedKey(queryKey);
    } catch (err) {
      if(current())setError(typeof err.response?.data?.error==='string'?err.response.data.error:t('orders.loadError'));
    } finally {
      if(current())setLoading(false);
    }
  };

  useAppResume(loadOrders);

  const language = i18n.resolvedLanguage || i18n.language;
  const notSetText = t('orders.notSet');
  const ready=!loading&&!error&&loadedKey===queryKey;
  const visibleOrders = ready?orders:[];

  // RB1 — One-tap reorder: jump to the restaurant with the past order; the
  // restaurant page rebuilds the cart from the current menu and opens it.
  const handleReorder = (order) => {
    const restaurantId = order.restaurant_id ?? order.restaurantId;
    if (!restaurantId) {
      toast.error(t('food.restaurant.reorderError'));
      return;
    }
    navigate(`/food/restaurants/${restaurantId}`, { state: { reorderOrder: order } });
  };
  const isPastOrder = (order) => !matchesOrderFilter(order, 'active');

  const derivedStats = {
    // Totals come from the server over all orders, never from the loaded page.
    total_orders: ready ? serverStats?.total ?? (filter==='all'?total:null) : null,
    completed_orders: ready ? serverStats?.completed ?? null : null,
    active_orders: ready ? serverStats?.active ?? null : null,
  };
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const showingFrom = total === 0 ? 0 : page * PAGE_SIZE + 1;
  const showingTo = Math.min(total, (page + 1) * PAGE_SIZE);

  return (
    <PageShell>
      <PageMeta title={t('orders.title')} description={t('orders.description')} />
      <div className="orders-page food-experience">
        <header className="orders-hero">
          <div>
            <p className="orders-kicker">{t('orders.foodKicker')}</p>
            <h1>{t('orders.title')}</h1>
            <p>{t('orders.foodHeroDescription')}</p>
          </div>
          <div className="orders-hero-actions">
            <Link to="/restaurants" className="orders-btn orders-btn-primary">
              <ShoppingBag size={16} />
              {t('orders.browseRestaurants')}
            </Link>
            <button type="button" className="orders-btn" onClick={loadOrders} disabled={loading} data-track="ui.c49051010e.1">
              <RefreshCw size={16} />
              {t('common.refresh')}
            </button>
          </div>
        </header>

        <section className="orders-stats" aria-label={t('orders.summaryAriaLabel')}>
          <SummaryCard label={t('orders.totalOrders')} value={derivedStats.total_orders} icon={Receipt} />
          <SummaryCard label={t('orders.completedOrders')} value={derivedStats.completed_orders} icon={CheckCircle2} tone="success" />
          <SummaryCard label={t('orders.activeOrders')} value={derivedStats.active_orders} icon={Clock3} tone="warn" />
        </section>

        <section className="orders-panel" aria-label={t('orders.yourOrders')}>
          <div className="orders-panel-header">
            <div>
              <h2>{t('orders.yourOrders')}</h2>
              <p>{t('orders.panelDescription')}</p>
            </div>
            <div className="orders-filters">
              {['all', 'active', 'completed', 'cancelled'].map(status => (
                <button
                  key={status}
                  type="button"
                  onClick={() => { setFilter(status); setPage(0); }}
                  aria-pressed={filter === status}
                  className={filter === status ? 'active' : ''} data-track="ui.c49051010e.2"
                >
                  {statusLabel(status, t)}
                </button>
              ))}
            </div>
          </div>

          {(!ready&&!error) ? (
            <div className="orders-loading">
              <div className="orders-spinner" />
              <p>{t('common.loading')}</p>
            </div>
          ) : error ? (
            <div className="orders-error">
              <p>{error}</p>
              <button type="button" className="orders-btn" onClick={loadOrders} data-track="ui.c49051010e.3">{t('common.tryAgain')}</button>
            </div>
          ) : visibleOrders.length === 0 ? (
            <EmptyOrders filter={filter} t={t} />
          ) : (
            <div className="orders-list">
              <div className="orders-list-head">
                <span>{t('orders.orderId')}</span>
                <span>{t('orders.date')}</span>
                <span>{t('orders.items')}</span>
                <span>{t('orders.total')}</span>
                <span>{t('orders.status')}</span>
                <span>{t('common.action')}</span>
              </div>
              {visibleOrders.map(order => (
                <article key={order.id} className="orders-row">
                  <div className="orders-tenant-cell">
                    <TenantIdentity name={order.restaurant_name} logoUrl={order.restaurant_logo_url} fallbackName={t('orders.restaurantOrder')} headingLevel={null} size="sm">
                      <small>#{order.id}</small>
                    </TenantIdentity>
                  </div>
                  <span className="orders-row-date"><small>{t('orders.date')}</small>{formatDate(order.created_at, language, notSetText)}</span>
                  <span className="orders-row-quantity"><small>{t('orders.items')}</small>{itemCount(order) || '-'}</span>
                  <span className="orders-total"><small>{t('orders.total')}</small>{/^[A-Z]{3}$/.test(order.currency_code||'')&&order.total_cents!=null?formatMinorUnits(order.total_cents,order.currency_code,language):'—'}</span>
                  <span className={`orders-status orders-status-${order.status}`}>
                    {statusLabel(order.status, t)}
                  </span>
                  <div className="orders-row-actions">
                    {isPastOrder(order) && (
                      <button type="button" onClick={() => handleReorder(order)} data-track="ui.c49051010e.4">
                        <RotateCcw size={15} />
                        {t('food.restaurant.reorder')}
                      </button>
                    )}
                    <button type="button" onClick={() => navigate(`/food/orders/${order.id}`)} data-track="ui.c49051010e.5">
                      {t('common.view')}
                      <ArrowRight size={15} />
                    </button>
                  </div>
                </article>
              ))}
              <div className="orders-pagination" aria-label={t('orders.pagination')}>
                <span>{t('orders.showingRange', { from: showingFrom, to: showingTo, total })}</span>
                <button type="button" className="orders-btn" onClick={() => setPage((p) => Math.max(0, p - 1))} disabled={page === 0 || loading} data-track="ui.c49051010e.6">
                  {t('orders.previousPage')}
                </button>
                <span>{t('orders.pageOf', { page: page + 1, pages: pageCount })}</span>
                <button type="button" className="orders-btn" onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))} disabled={page >= pageCount - 1 || loading} data-track="ui.c49051010e.7">
                  {t('orders.nextPage')}
                </button>
              </div>
            </div>
          )}
        </section>

      </div>
    </PageShell>
  );
}

function SummaryCard({ label, value, icon: Icon, tone = 'neutral' }) {
  return (
    <div className={`orders-summary-card tone-${tone}`}>
      <div className="orders-summary-icon">
        <Icon size={18} />
      </div>
      <span>{label}</span>
      <strong>{value??'—'}</strong>
    </div>
  );
}

function EmptyOrders({ filter, t }) {
  const filtered = filter !== 'all';
  return (
    <div className="orders-empty">
      <div className="orders-empty-main">
        <div className="orders-empty-icon">
          <ShoppingBag size={34} />
        </div>
        <p className="orders-kicker">{filtered ? t('orders.empty.filteredKicker') : t('orders.empty.kicker')}</p>
        <h2>{filtered ? t('orders.empty.filteredTitle') : t('orders.empty.title')}</h2>
        <p>
          {filtered
            ? t('orders.empty.filteredText')
            : t('orders.empty.foodText')}
        </p>
        <div className="orders-empty-actions">
          <Link to="/restaurants" className="orders-btn orders-btn-primary">
            {t('orders.browseRestaurants')}
            <ArrowRight size={16} />
          </Link>
        </div>
      </div>
      <div className="orders-empty-side">
        <h3>{t('orders.empty.helpTitle')}</h3>
        <ul>
          <li>{t('orders.empty.help1')}</li>
          <li>{t('orders.empty.help2')}</li>
          <li>{t('orders.empty.help3')}</li>
          <li>{t('orders.empty.help4')}</li>
        </ul>
      </div>
    </div>
  );
}
