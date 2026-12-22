import React, { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router-dom';
import { TrendingUp, Eye, Heart, BarChart3, DollarSign, Star, Wrench, Camera, ShieldCheck, Receipt, RefreshCw } from 'lucide-react';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import api from '../api/axios';
import toast from 'react-hot-toast';
import { formatDate } from '../lib/format';
import { formatRentalMoney } from '../utils/toolRentalMoney';
import './ToolRentalsAnalytics.css';

interface ToolMetric {
  id: number;
  name: string;
  views: number;
  favorites: number;
  inquiries: number;
  completed_bookings: number;
  total_revenue: number;
  total_invoiced: number;
  currency?: string | null;
  revenue_currency?: string | null;
  invoiced_currency?: string | null;
  avg_rating: number;
}

interface MonthlyRevenue {
  month: string;
  revenue: number;
  invoiced: number;
  bookings: number;
  currency?: string | null;
}

interface DashboardData {
  tools: Array<{ id: number; name: string; daily_rate: number }>;
  totalViews: number;
  totalFavorites: number;
  totalBookings: number;
  completedBookings: number;
  totalRevenue: number;
  totalInvoiced: number;
  revenueCurrency?: string | null;
  invoicedCurrency?: string | null;
  // G11S-B1: earnings grouped by stamped currency, never summed across.
  revenueByCurrency?: Array<{ currency: string | null; amount: number }>;
  invoicedByCurrency?: Array<{ currency: string | null; amount: number }>;
  monthlyRevenue: MonthlyRevenue[];
  toolMetrics: ToolMetric[];
}

const ToolRentalsAnalytics: React.FC = () => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  // Group 11 item 597: utilization (booked vs available days).
  const [utilization, setUtilization] = useState<any>(null);
  const [utilStart, setUtilStart] = useState('');
  const [utilEnd, setUtilEnd] = useState('');

  useEffect(() => {
    loadDashboard();
    loadUtilization();
  }, []);

  const loadUtilization = async (startDate?: string, endDate?: string) => {
    try {
      const params: Record<string, string> = {};
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;
      const { data: utilData } = await api.get('/tool-rentals/analytics/utilization', { params });
      setUtilization(utilData);
    } catch (err) {
      console.error('Utilization load error:', err);
    }
  };

  const loadDashboard = async () => {
    try {
      setLoading(true);
      const { data: analyticsData } = await api.get('/tool-rentals/analytics/dashboard');
      setData(analyticsData);
    } catch (err) {
      toast.error(t('toolRentals.analyticsLoadError') || 'Failed to load analytics');
      console.error('Analytics load error:', err);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <PageShell>
        <div className="analytics-container analytics-page-shell">
          <div className="analytics-skeleton">Loading analytics...</div>
        </div>
      </PageShell>
    );
  }

  if (!data || data.tools.length === 0) {
    return (
      <PageShell>
        <PageMeta
          title={t('toolRentals.analytics')}
          description="Track tool-rental demand, bookings, completed rentals, and revenue."
        />
        <div className="analytics-container analytics-page-shell">
          <header className="analytics-hero">
            <div>
              <p className="analytics-kicker">Tool rental business</p>
              <h1>{t('toolRentals.analyticsDashboard') || 'Tool Rentals Analytics'}</h1>
              <p>
                See how your tools turn into attention, bookings, completed rentals, and revenue.
                Once you list equipment, this page becomes the command center for pricing and demand.
              </p>
            </div>
          </header>

          <div className="analytics-empty-v2">
            <div className="analytics-empty-main">
              <div className="analytics-empty-icon"><Wrench size={34} /></div>
              <p className="analytics-kicker">No tools listed yet</p>
              <h2>Your analytics dashboard is ready before your first rental.</h2>
              <p>
                List a tool with clear photos, daily pricing, deposit rules, and pickup instructions.
                OxSteed will start tracking views, favorites, booking interest, completed rentals, and revenue here.
              </p>
              <div className="analytics-empty-actions">
                <Link to="/dashboard?tab=skills" className="analytics-btn-primary">List a tool</Link>
                <button onClick={() => navigate('/tool-rentals')} className="analytics-btn-secondary" data-track="ui.dbb37b1939.1">
                  Browse tool marketplace
                </button>
                <Link to="/features#tool-rentals" className="analytics-btn-secondary">Learn how rentals connect</Link>
              </div>
            </div>
            <div className="analytics-empty-side">
              <h3>What to optimize first</h3>
              <ul>
                <li><Camera size={16} /> Add real photos that show size, condition, and accessories.</li>
                <li><DollarSign size={16} /> Set a daily rate that makes renting easier than buying.</li>
                <li><ShieldCheck size={16} /> Use deposits and terms for expensive or high-risk equipment.</li>
                <li><Receipt size={16} /> Send invoices and keep payment history connected to bookings.</li>
              </ul>
            </div>
          </div>
        </div>
      </PageShell>
    );
  }

  // Calculate conversion metrics
  const clickThruRate = data.totalViews > 0 ? ((data.totalBookings / data.totalViews) * 100).toFixed(1) : 0;
  const completionRate = data.totalBookings > 0 ? ((data.completedBookings / data.totalBookings) * 100).toFixed(1) : 0;

  return (
    <PageShell>
      <div className="analytics-container analytics-page-shell">
        <PageMeta
          title={t('toolRentals.analytics')}
          description="Track tool-rental demand, bookings, completed rentals, and revenue."
        />

        <div className="analytics-header analytics-header-v2">
          <div>
            <p className="analytics-kicker">Tool rental business</p>
            <h1>{t('toolRentals.analyticsDashboard') || 'Tool Rentals Analytics'}</h1>
            <p>Understand demand, conversion, revenue, and which tools deserve better photos, pricing, or promotion.</p>
          </div>
          <div className="analytics-header-actions">
            <Link to="/dashboard?tab=skills" className="analytics-btn-secondary">Manage listings</Link>
            <button onClick={loadDashboard} className="analytics-refresh-btn" data-track="ui.dbb37b1939.2">
              <RefreshCw size={16} />
              {t('common.refresh') || 'Refresh'}
            </button>
          </div>
        </div>

      {/* Key Metrics */}
      <div className="analytics-metrics-grid">
        <div className="analytics-metric-card">
          <div className="analytics-metric-icon views">
            <Eye className="w-6 h-6" />
          </div>
          <div className="analytics-metric-content">
            <div className="analytics-metric-label">{t('toolRentals.totalViews') || 'Total Views'}</div>
            <div className="analytics-metric-value">{data.totalViews.toLocaleString()}</div>
          </div>
        </div>

        <div className="analytics-metric-card">
          <div className="analytics-metric-icon favorites">
            <Heart className="w-6 h-6" />
          </div>
          <div className="analytics-metric-content">
            <div className="analytics-metric-label">{t('toolRentals.totalFavorites') || 'Total Favorites'}</div>
            <div className="analytics-metric-value">{data.totalFavorites.toLocaleString()}</div>
          </div>
        </div>

        <div className="analytics-metric-card">
          <div className="analytics-metric-icon bookings">
            <BarChart3 className="w-6 h-6" />
          </div>
          <div className="analytics-metric-content">
            <div className="analytics-metric-label">{t('toolRentals.totalBookings') || 'Total Bookings'}</div>
            <div className="analytics-metric-value">{data.totalBookings.toLocaleString()}</div>
            <div className="analytics-metric-subtext">
              {data.completedBookings} {t('toolRentals.completed') || 'completed'}
            </div>
          </div>
        </div>

        <div className="analytics-metric-card">
          <div className="analytics-metric-icon revenue">
            <DollarSign className="w-6 h-6" />
          </div>
          <div className="analytics-metric-content">
            <div className="analytics-metric-label">{t('toolRentals.totalRevenue') || 'Total Revenue'}</div>
            {(data.revenueByCurrency?.length ?? 0) > 1 ? (
              <div className="analytics-metric-value">
                {data.revenueByCurrency!.map((row) => (
                  <div key={row.currency || 'unstamped'}>{formatRentalMoney(row.amount, row.currency)}</div>
                ))}
              </div>
            ) : (
              <div className="analytics-metric-value">{formatRentalMoney(data.totalRevenue, data.revenueCurrency)}</div>
            )}
            <div className="analytics-metric-subtext">
              {(data.revenueByCurrency?.length ?? 0) > 1
                ? t('toolRentals.earningsByCurrency')
                : t('toolRentals.totalRevenueSubtext') || 'Paid or completed bookings'}
            </div>
          </div>
        </div>

        {/* Wave 3 (599, D-574): invoiced, not yet paid, shown separately
            so unpaid invoices never read as revenue. */}
        <div className="analytics-metric-card">
          <div className="analytics-metric-icon revenue">
            <Receipt className="w-6 h-6" />
          </div>
          <div className="analytics-metric-content">
            <div className="analytics-metric-label">{t('toolRentals.totalInvoiced') || 'Invoiced'}</div>
            {(data.invoicedByCurrency?.length ?? 0) > 1 ? (
              <div className="analytics-metric-value">
                {data.invoicedByCurrency!.map((row) => (
                  <div key={row.currency || 'unstamped'}>{formatRentalMoney(row.amount, row.currency)}</div>
                ))}
              </div>
            ) : (
              <div className="analytics-metric-value">{formatRentalMoney(data.totalInvoiced, data.invoicedCurrency)}</div>
            )}
            <div className="analytics-metric-subtext">
              {t('toolRentals.totalInvoicedSubtext') || 'Unpaid invoices'}
            </div>
          </div>
        </div>
      </div>

      {/* Performance Metrics */}
      <div className="analytics-performance">
        <h2>{t('toolRentals.performanceMetrics') || 'Performance Metrics'}</h2>
        <div className="analytics-performance-grid">
          <div className="analytics-performance-card">
            <div className="analytics-performance-label">{t('toolRentals.clickThruRate') || 'Click-Through Rate'}</div>
            <div className="analytics-performance-value">{clickThruRate}%</div>
            <div className="analytics-performance-desc">
              {t('toolRentals.clickThruDesc') || 'Bookings ÷ Views'}
            </div>
          </div>
          <div className="analytics-performance-card">
            <div className="analytics-performance-label">{t('toolRentals.completionRate') || 'Completion Rate'}</div>
            <div className="analytics-performance-value">{completionRate}%</div>
            <div className="analytics-performance-desc">
              {t('toolRentals.completionDesc') || 'Completed ÷ Bookings'}
            </div>
          </div>
          <div className="analytics-performance-card">
            <div className="analytics-performance-label">{t('toolRentals.avgRating') || 'Avg Rating'}</div>
            <div className="analytics-performance-value">
              {data.toolMetrics.length > 0
                ? (data.toolMetrics.reduce((sum, t) => sum + t.avg_rating, 0) / data.toolMetrics.length).toFixed(1)
                : 'N/A'}
            </div>
            <div className="analytics-performance-desc">
              <Star className="w-4 h-4 inline" /> {t('toolRentals.fromReviews') || 'from reviews'}
            </div>
          </div>
        </div>
      </div>

      {/* Monthly Revenue Chart */}
      {data.monthlyRevenue.length > 0 && (
        <div className="analytics-chart">
          <h2>{t('toolRentals.revenueOverTime') || 'Revenue Over Time'}</h2>
          <div className="analytics-bar-chart">
            {data.monthlyRevenue.map((month, idx) => (
              <div key={idx} className="analytics-bar-item">
                <div className="analytics-bar-wrapper">
                  <div
                    className="analytics-bar"
                    style={{
                      height: `${(month.revenue / Math.max(...data.monthlyRevenue.filter(m => (m.currency || null) === (month.currency || null)).map(m => m.revenue), 1)) * 180}px`
                    }}
                  />
                </div>
                <div className="analytics-bar-label">
                  {formatDate(month.month, { month: 'short', year: '2-digit', day: undefined })}
                </div>
                <div className="analytics-bar-value">{formatRentalMoney(month.revenue, month.currency, { fractionDigits: 0 })}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Group 11 item 597: utilization — booked days vs available days
          over the selected period, per tool and overall. */}
      {utilization && (
        <div className="analytics-tools-table">
          <h2>{t('toolRentals.utilizationTitle') || 'Utilization'}</h2>
          <p>
            {t('toolRentals.utilizationOverall') || 'Overall'}: {(utilization.overall_utilization * 100).toFixed(1)}%
            {' · '}{utilization.total_booked_days} / {utilization.total_available_days} {t('toolRentals.utilizationDays') || 'days'}
            {' · '}{formatDate(utilization.start_date)} – {formatDate(utilization.end_date)}
          </p>
          <div className="analytics-header-actions">
            <label>
              {t('toolRentals.startDate') || 'Start Date'}
              <input type="date" value={utilStart} onChange={(e) => setUtilStart(e.target.value)} />
            </label>
            <label>
              {t('toolRentals.endDate') || 'End Date'}
              <input type="date" value={utilEnd} onChange={(e) => setUtilEnd(e.target.value)} />
            </label>
            <button onClick={() => loadUtilization(utilStart || undefined, utilEnd || undefined)} className="analytics-btn-secondary" data-track="ui.dbb37b1939.3">
              {t('common.refresh') || 'Refresh'}
            </button>
          </div>
          <div className="analytics-table-wrapper">
            <table className="analytics-table">
              <thead>
                <tr>
                  <th>{t('toolRentals.toolName') || 'Tool Name'}</th>
                  <th>{t('toolRentals.utilizationBooked') || 'Booked days'}</th>
                  <th>{t('toolRentals.utilizationAvailable') || 'Available days'}</th>
                  <th>{t('toolRentals.utilizationRate') || 'Utilization'}</th>
                </tr>
              </thead>
              <tbody>
                {utilization.tools.map((tool: any) => (
                  <tr key={tool.tool_id}>
                    <td className="analytics-table-name">{tool.name}</td>
                    <td>{tool.booked_days}</td>
                    <td>{tool.available_days}</td>
                    <td>{(tool.utilization * 100).toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>{t('toolRentals.earningsGrossNote') || 'Earnings shown here are gross amounts recorded off-platform; there is no settlement leg while rental payments stay off-platform.'}</p>
        </div>
      )}

      {/* Tool Performance Table */}
      <div className="analytics-tools-table">
        <h2>{t('toolRentals.toolPerformance') || 'Tool Performance'}</h2>
        <div className="analytics-table-wrapper">
          <table className="analytics-table">
            <thead>
              <tr>
                <th>{t('toolRentals.toolName') || 'Tool Name'}</th>
                <th>{t('toolRentals.views') || 'Views'}</th>
                <th>{t('toolRentals.favorites') || 'Favorites'}</th>
                <th>{t('toolRentals.inquiries') || 'Inquiries'}</th>
                <th>{t('toolRentals.completed') || 'Completed'}</th>
                <th>{t('toolRentals.revenue') || 'Revenue'}</th>
                <th>{t('toolRentals.invoiced') || 'Invoiced'}</th>
                <th>{t('toolRentals.rating') || 'Rating'}</th>
              </tr>
            </thead>
            <tbody>
              {data.toolMetrics.map(tool => (
                <tr key={tool.id}>
                  <td className="analytics-table-name">{tool.name}</td>
                  <td>{tool.views.toLocaleString()}</td>
                  <td>{tool.favorites.toLocaleString()}</td>
                  <td>{tool.inquiries.toLocaleString()}</td>
                  <td>{tool.completed_bookings}</td>
                  <td>{formatRentalMoney(tool.total_revenue, tool.revenue_currency)}</td>
                  <td>{formatRentalMoney(tool.total_invoiced || 0, tool.invoiced_currency)}</td>
                  <td>
                    {tool.avg_rating > 0 ? (
                      <span className="analytics-rating">
                        <Star className="w-4 h-4" />
                        {tool.avg_rating.toFixed(1)}
                      </span>
                    ) : (
                      'N/A'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      </div>
    </PageShell>
  );
};

export default ToolRentalsAnalytics;
