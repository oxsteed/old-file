import React, { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import axios from '../../../api/axios';
import { useAbortableFetch } from '../../lib/useAbortableFetch';
import AdminErrorState from '../../lib/AdminErrorState';
import SectionLoadError from '../../../components/SectionLoadError';
import '../../../styles/logistics/LogisticsHomePage.css';
import '../../../styles/logistics/LogisticsWorkspaces.css';

export default function WarehouseOpsDashboard() {
  const { t } = useTranslation();
  const { data, loading, error, reload } = useAbortableFetch(async (signal) => {
    // Direct requests (not the api wrappers) so the abort signal reaches the network calls.
    const [warehouses, receipts, allocations] = await Promise.all([
      axios.get('/logistics/warehouses', { signal }).then(r => r.data),
      axios.get('/logistics/inventory-receipts', { signal }).then(r => r.data),
      axios.get('/logistics/allocations', { signal }).then(r => r.data),
    ]);
    return {
      warehouses: warehouses.data || [],
      receipts: receipts.data || [],
      allocations: allocations.data || [],
    };
  }, []);

  const warehouses  = data?.warehouses  || [];
  const receipts    = data?.receipts    || [];
  const allocations = data?.allocations || [];
  // D-3130: authoritative counts settle on their own. Failure is named
  // with an exact retry, stale counts stay, and unknown totals render
  // as unknown, never as capped list lengths or false zeros.
  const [counts, setCounts] = useState(null);
  const [sectionErrors, setSectionErrors] = useState({});
  const loadCounts = useCallback(async () => {
    try {
      const r = await axios.get('/logistics/dashboard/warehouse-counts');
      setCounts(r.data?.counts || null);
      setSectionErrors((e) => ({ ...e, counts: false }));
    } catch { setSectionErrors((e) => ({ ...e, counts: true })); }
  }, []);
  useEffect(() => { loadCounts(); }, [loadCounts]);
  const totalOrUnknown = (total) => (Number.isFinite(total) ? total : '—');

  return (
    <div className="lx-page">
      <div className="lx-page-header">
        <h1 className="lx-page-title">{t('adminWarehouseOps.title')}</h1>
        <p className="lx-page-sub">{t('adminWarehouseOps.subtitle')}</p>
      </div>
      {loading && <div className="lx-loading">{t('common.loading')}</div>}
      {!loading && error && <AdminErrorState onRetry={reload} />}
      {!loading && !error && (
      <>
      {sectionErrors.counts && <div className="mb-4"><SectionLoadError compact onRetry={loadCounts} /></div>}
      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(180px, 1fr))', gap:'1rem', marginBottom:'1.5rem' }}>
        {[
          [t('adminWarehouseOps.stats.warehouses'), totalOrUnknown(counts?.totalWarehouses), '🏗'],
          [t('adminWarehouseOps.stats.openReceipts'), totalOrUnknown(counts?.openReceipts), '📥'],
          [t('adminWarehouseOps.stats.allocations'), totalOrUnknown(counts?.totalAllocations), '📊'],
          [t('adminWarehouseOps.stats.deliveries'), totalOrUnknown(counts?.totalDeliveries), '🚚'],
        ].map(([label, value, icon]) => (
          <div key={label} className="lx-card" style={{ textAlign:'center' }}>
            <div style={{ fontSize:'1.4rem' }}>{icon}</div>
            <div style={{ fontSize:'1.4rem', fontWeight:800, color:'var(--color-primary)' }}>{value}</div>
            <div style={{ color:'var(--color-text-muted)', fontSize:'.8rem', fontWeight:600 }}>{label}</div>
          </div>
        ))}
      </div>
      <div className="lx-table-wrap">
        <table className="lx-table">
          <thead><tr><th>{t('adminWarehouseOps.table.warehouse')}</th><th>{t('adminWarehouseOps.table.country')}</th><th>{t('adminWarehouseOps.table.openReceipts')}</th><th>{t('adminWarehouseOps.table.pendingAllocations')}</th></tr></thead>
          <tbody>
            {warehouses.map((warehouse) => (
              <tr key={warehouse.id}>
                <td>{warehouse.name}</td>
                <td>{warehouse.country}</td>
                <td>{receipts.filter((row) => row.warehouse_id === warehouse.id && row.status !== 'reconciled').length}</td>
                <td>{allocations.filter((row) => row.warehouse_id === warehouse.id && row.status !== 'released').length}</td>
              </tr>
            ))}
            {warehouses.length === 0 && <tr><td colSpan={4} className="lx-table-empty-cell">{t('adminWarehouseOps.noWarehouses')}</td></tr>}
          </tbody>
        </table>
      </div>
      </>
      )}
    </div>
  );
}
