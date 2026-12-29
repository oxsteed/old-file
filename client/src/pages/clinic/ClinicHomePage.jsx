import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Building2, Plus } from 'lucide-react';
import PageShell from '../../components/PageShell';
import { createClinic, listMyClinics } from '../../api/clinic';
import './ClinicWorkspace.css';

// Clinic entry point: pick one of my clinics, or set one up. The clinic
// name leads (tenant identity); OxSteed stays a small footer line inside
// the workspace itself.
export default function ClinicHomePage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [clinics, setClinics] = useState(null);
  const [error, setError] = useState(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ name: '', commune: '', department: '', defaultCurrency: 'HTG' });
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let alive = true;
    listMyClinics()
      .then((rows) => { if (alive) setClinics(rows || []); })
      .catch(() => { if (alive) setError(t('clinic.loadError')); });
    return () => { alive = false; };
  }, [t]);

  const submitCreate = async (event) => {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const clinic = await createClinic({
        name: form.name.trim(),
        commune: form.commune.trim() || undefined,
        department: form.department.trim() || undefined,
        defaultCurrency: form.defaultCurrency,
      });
      navigate(`/clinic/${clinic.id}`);
    } catch (err) {
      setError(err?.response?.data?.error || t('clinic.loadError'));
      setCreating(false);
    }
  };

  return (
    <PageShell>
      <div className="clinic-home ox-density-operator">
        <header className="clinic-home__head">
          <Building2 size={26} aria-hidden />
          <div>
            <h1>{t('clinic.home.title')}</h1>
            <p>{t('clinic.home.subtitle')}</p>
          </div>
        </header>

        {error ? <p className="clinic-alert" role="alert">{error}</p> : null}

        {clinics === null ? (
          <p className="clinic-muted">{t('clinic.loading')}</p>
        ) : (
          <>
            {clinics.length > 0 ? (
              <ul className="clinic-picker">
                {clinics.map((clinic) => (
                  <li key={clinic.id}>
                    <button
                      type="button"
                      className="clinic-picker__row"
                      onClick={() => navigate(`/clinic/${clinic.id}`)}
                    >
                      <span className="clinic-picker__main">
                        <strong>{clinic.name}</strong>
                        <span className="clinic-muted">
                          {[clinic.commune, clinic.department].filter(Boolean).join(', ')}
                        </span>
                      </span>
                      <span className="clinic-chip">{t(`clinic.roles.${clinic.role}`)}</span>
                      <span className="clinic-picker__open">{t('clinic.home.open')}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="clinic-muted">{t('clinic.home.empty')}</p>
            )}

            {showCreate ? (
              <form className="clinic-form" onSubmit={submitCreate}>
                <h2>{t('clinic.home.createTitle')}</h2>
                <label>
                  <span>{t('clinic.home.nameLabel')}</span>
                  <input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    autoComplete="organization"
                  />
                </label>
                <div className="clinic-form__grid">
                  <label>
                    <span>{t('clinic.home.communeLabel')}</span>
                    <input
                      value={form.commune}
                      onChange={(e) => setForm({ ...form, commune: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{t('clinic.home.departmentLabel')}</span>
                    <input
                      value={form.department}
                      onChange={(e) => setForm({ ...form, department: e.target.value })}
                    />
                  </label>
                  <label>
                    <span>{t('clinic.home.currencyLabel')}</span>
                    <select
                      value={form.defaultCurrency}
                      onChange={(e) => setForm({ ...form, defaultCurrency: e.target.value })}
                    >
                      <option value="HTG">HTG</option>
                      <option value="USD">USD</option>
                    </select>
                  </label>
                </div>
                <div className="clinic-form__actions">
                  <button type="submit" className="clinic-btn clinic-btn--primary" disabled={creating}>
                    {t('clinic.home.createButton')}
                  </button>
                  <button
                    type="button"
                    className="clinic-btn clinic-btn--quiet"
                    onClick={() => setShowCreate(false)}
                  >
                    {t('clinic.cancel')}
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="clinic-btn clinic-btn--primary"
                onClick={() => setShowCreate(true)}
              >
                <Plus size={16} aria-hidden /> {t('clinic.home.createTitle')}
              </button>
            )}
          </>
        )}
      </div>
      <footer className="clinic-powered">{t('clinic.poweredBy')}</footer>
    </PageShell>
  );
}
