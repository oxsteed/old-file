import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import api from '../api/axios';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import './OxsteedVerifyPage.css';

// OxSteed Verify developer docs and pricing (D-2513, D-2518).
// One catalog truth from GET /api/verify/products: availability is
// capability truth, pricing is per completed check, sandbox is
// synthetic and free, tenant access is invite-only. Nothing here
// offers a product that cannot complete.
const PRODUCT_LABELS = {
  document_check: 'productDocument',
  liveness_face_match: 'productLiveness',
  dedup_check: 'productDedupCheck',
  dedup_enroll: 'productDedupEnroll',
  tier_attestation: 'productTier',
  assisted_enrollment: 'productAssisted',
};

export default function VerifyProductsPage() {
  const { t } = useTranslation();
  const [catalog, setCatalog] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get('/verify/products')
      .then((res) => setCatalog(res.data))
      .catch(() => setError(t('oxsteedVerify.error')));
  }, [t]);

  const availabilityLabel = (product) => {
    if (product.productionAvailable) return t('oxsteedVerify.availabilityProduction');
    if (product.sandboxAvailable) return t('oxsteedVerify.availabilitySandbox');
    return t('oxsteedVerify.availabilityDisabled');
  };
  const formatPrice = (minor, currency) => {
    const major = currency === 'HTG' ? minor / 100 : minor / 100;
    return major.toFixed(2);
  };

  return (
    <PageShell>
    <PageMeta title={t('oxsteedVerify.productsTitle')} description={t('oxsteedVerify.productsSubtitle')} />
    <main className="oxsteed-verify-page">
      <h1>{t('oxsteedVerify.productsTitle')}</h1>
      <p>{t('oxsteedVerify.productsSubtitle')}</p>
      <p><strong>{t('oxsteedVerify.productsInviteOnly')}</strong></p>
      <p>{t('oxsteedVerify.productsVerdictsOnly')}</p>
      <p>{t('oxsteedVerify.productsAccessPath')} <Link to="/support/report">{t('oxsteedVerify.productsRequestAccess')}</Link></p>
      <p><Link to="/verify">{t('oxsteedVerify.title')}</Link></p>
      {error && <p role="alert">{error}</p>}
      {!catalog && !error && <p>{t('oxsteedVerify.loading')}</p>}
      {catalog && (
        <section className="verify-card">
          <ul className="verify-list">
            {(catalog.products || []).map((product) => (
              <li key={product.product}>
                <span>
                  <strong>{t(`oxsteedVerify.${PRODUCT_LABELS[product.product] || product.product}`)}</strong>
                  {' · '}{availabilityLabel(product)}
                  <br />
                  {t('oxsteedVerify.docsEndpoint')}: <span className="verify-token">{product.endpoint}</span>
                  {' · '}{t('oxsteedVerify.docsScope')}: <span className="verify-token">{product.scope}</span>
                  <br />
                  {t('oxsteedVerify.pricePerEvent', {
                    price: formatPrice(product.pricingMinor?.USD ?? 0, 'USD'),
                    currency: 'USD',
                  })}
                  {' · '}
                  {t('oxsteedVerify.pricePerEvent', {
                    price: formatPrice(product.pricingMinor?.HTG ?? 0, 'HTG'),
                    currency: 'HTG',
                  })}
                  <br />
                  {t('oxsteedVerify.sandboxFree')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
    </PageShell>
  );
}
