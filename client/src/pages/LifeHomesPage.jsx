import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import api from '../api/axios';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';

export default function LifeHomesPage() {
  const { t } = useTranslation();
  const [homes, setHomes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setFailed(false);
    api.get('/house/my')
      .then((r) => {
        if (!cancelled) setHomes(Array.isArray(r.data) ? r.data : []);
      })
      .catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [attempt]);

  return (
    <div className="min-h-screen flex flex-col" style={{ background: 'var(--color-bg, #030712)', color: 'var(--color-text, #f3f4f6)' }}>
      <Navbar />
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 py-8 flex flex-col gap-6">
        <div>
          <Link to="/dashboard" className="text-sm text-fg-orange-muted underline">{t('lifePages.backToDashboard')}</Link>
          <h1 className="text-3xl font-bold tracking-tight mt-2">{t('lifePages.homes.title')}</h1>
          <p className="text-sm mt-1" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{t('lifePages.homes.subtitle')}</p>
        </div>

        {loading ? (
          <p className="text-sm" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{t('lifePages.loading')}</p>
        ) : failed ? (
          <div role="alert" className="rounded-xl p-4 flex items-center justify-between gap-3" style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)' }}>
            <span className="text-sm" style={{ color: '#fca5a5' }}>{t('lifePages.loadFailed')}</span>
            <button type="button" onClick={() => setAttempt((a) => a + 1)} className="shrink-0 text-sm font-semibold text-fg-red underline">{t('common.retry')}</button>
          </div>
        ) : homes.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{t('lifePages.homes.empty')}</p>
        ) : (
          <ul className="grid sm:grid-cols-2 gap-3">
            {homes.map((h) => (
              <li key={h.id} className="rounded-xl border p-4" style={{ borderColor: 'var(--color-border, #1f2937)' }}>
                <div className="text-base font-semibold">{h.nickname || h.address}</div>
                <div className="text-sm mt-1" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>
                  {[h.address, h.city, h.state, h.zip].filter(Boolean).join(', ')}
                </div>
                <div className="text-sm mt-2">
                  {[h.bedrooms != null ? t('lifePages.homes.beds', { count: h.bedrooms }) : null,
                    h.bathrooms != null ? t('lifePages.homes.baths', { count: h.bathrooms }) : null,
                    h.sqft != null ? t('lifePages.homes.sqft', { count: h.sqft }) : null,
                    h.year_built != null ? t('lifePages.homes.built', { year: h.year_built }) : null,
                    h.home_type || null].filter(Boolean).join(' · ')}
                </div>
                {h.notes && <p className="text-sm mt-2">{h.notes}</p>}
                {h.flood_zone && <p className="text-xs mt-2" style={{ color: 'var(--color-text-muted, #9ca3af)' }}>{t('lifePages.homes.floodZone', { zone: h.flood_zone })}</p>}
              </li>
            ))}
          </ul>
        )}
      </main>
      <Footer />
    </div>
  );
}
