import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  BadgePercent,
  CheckCircle2,
  ChevronDown,
  Printer,
  QrCode,
  ScanLine,
  Smartphone,
  Store,
  Wallet,
  Wrench,
} from 'lucide-react';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import './QrGeneratorLandingPage.css';
import '../styles/CreditCustomerExperience.css';
import './CreditQrSurface.css';

function Step({ index, title, description }) {
  return (
    <article className="qr-landing-step">
      <div className="qr-landing-step__marker" aria-hidden="true">
        <span>{String(index + 1).padStart(2, '0')}</span>
      </div>
      <div className="qr-landing-step__copy">
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
    </article>
  );
}

function FaqItem({ question, answer, open, onToggle, id }) {
  return (
    <div className="qr-landing-faq__item">
      <button
        type="button"
        className="qr-landing-faq__question"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={id}
      >
        <span>{question}</span>
        <ChevronDown
          size={18}
          aria-hidden="true"
          className={`qr-landing-faq__chevron${open ? ' is-open' : ''}`}
        />
      </button>
      {open && <p id={id} className="qr-landing-faq__answer">{answer}</p>}
    </div>
  );
}

export default function QrGeneratorLandingPage() {
  const { t } = useTranslation();
  const [openFaq, setOpenFaq] = useState(null);

  const steps = [
    { title: t('qrLanding.step1Title'), description: t('qrLanding.receivingStep1') },
    { title: t('qrLanding.step2Title'), description: t('qrLanding.step2Desc') },
    { title: t('qrLanding.step3Title'), description: t('qrLanding.receivingStep3') },
  ];

  const faqs = [
    { q: t('qrLanding.faq1Q'), a: t('qrLanding.faq1A') },
    { q: t('qrLanding.faq2Q'), a: t('qrLanding.receivingFaq') },
    { q: t('qrLanding.faq3Q'), a: t('qrLanding.faq3A') },
  ];

  const audiences = [
    { icon: Wrench, title: t('qrLanding.audience1Title'), desc: t('qrLanding.audience1Desc') },
    { icon: Store, title: t('qrLanding.audience2Title'), desc: t('qrLanding.audience2Desc') },
    { icon: Smartphone, title: t('qrLanding.receivingAudienceTitle'), desc: t('qrLanding.receivingAudienceDesc') },
  ];

  return (
    <PageShell>
      <PageMeta
        title={t('qrLanding.metaTitle')}
        description={t('qrLanding.receivingSubtitle')}
        url="/qr-generator"
      />
      <main className="qr-landing credit-customer-experience credit-qr-surface">
        {/* Hero */}
        <section className="qr-landing-hero">
          <p className="qr-landing-eyebrow">
            <QrCode size={16} aria-hidden="true" />
            {t('qrLanding.heroEyebrow')}
          </p>
          <h1>{t('qrLanding.heroTitle')}</h1>
          <p className="qr-landing-hero__subtitle">{t('qrLanding.receivingSubtitle')}</p>
          <div className="qr-landing-hero__ctas">
            <Link to="/login?next=/qr-payments" className="qr-landing-cta qr-landing-cta--primary">{t('qrLanding.receivingCta')}<ArrowRight size={18} aria-hidden="true"/></Link>
            <Link to="/login?next=/qr-generator" className="qr-landing-cta credit-experience-secondary">
              {t('qrLanding.studioCta')}
              <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </div>
          {/* Visual: sample QR flow */}
          <div className="qr-landing-demo" aria-hidden="true">
            <div className="qr-landing-demo__card">
              <QrCode size={64} />
              <span>{t('qrLanding.demoScan')}</span>
            </div>
            <ArrowRight size={24} className="qr-landing-demo__arrow" />
            <div className="qr-landing-demo__card">
              <ScanLine size={64} />
              <span>{t('qrLanding.demoPay')}</span>
            </div>
            <ArrowRight size={24} className="qr-landing-demo__arrow" />
            <div className="qr-landing-demo__card">
              <Wallet size={64} />
              <span>{t('qrLanding.demoPaid')}</span>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section className="qr-landing-section" aria-labelledby="qr-how">
          <h2 id="qr-how">{t('qrLanding.howItWorksTitle')}</h2>
          <div className="qr-landing-steps">
            {steps.map((step, i) => (
              <Step key={i} index={i} title={step.title} description={step.description} />
            ))}
          </div>
        </section>

        {/* Who it's for */}
        <section className="qr-landing-section" aria-labelledby="qr-audiences">
          <h2 id="qr-audiences">{t('qrLanding.audiencesTitle')}</h2>
          <div className="qr-landing-audiences">
            {audiences.map((a, i) => (
              <article key={i} className="qr-landing-audience">
                <a.icon size={28} aria-hidden="true" />
                <h3>{a.title}</h3>
                <p>{a.desc}</p>
              </article>
            ))}
          </div>
        </section>

        {/* Fees */}
        <section className="qr-landing-fees" aria-labelledby="qr-fees">
          <BadgePercent size={28} aria-hidden="true" />
          <div>
            <h2 id="qr-fees">{t('qrLanding.feesTitle')}</h2>
            <p>{t('qrLanding.receivingFees')}</p>
          </div>
        </section>

        {/* Print note */}
        <section className="qr-landing-print" aria-label={t('qrLanding.printTitle')}>
          <Printer size={22} aria-hidden="true" />
          <p>{t('qrLanding.printDesc')}</p>
        </section>

        {/* FAQ */}
        <section className="qr-landing-section" aria-labelledby="qr-faq">
          <h2 id="qr-faq">{t('qrLanding.faqTitle')}</h2>
          <div className="qr-landing-faq">
            {faqs.map((faq, i) => (
              <FaqItem
                key={i}
                id={`qr-faq-answer-${i}`}
                question={faq.q}
                answer={faq.a}
                open={openFaq === i}
                onToggle={() => setOpenFaq(openFaq === i ? null : i)}
              />
            ))}
          </div>
        </section>

        {/* Final CTA */}
        <section className="qr-landing-final">
          <CheckCircle2 size={32} aria-hidden="true" />
          <h2>{t('qrLanding.receivingFinalTitle')}</h2>
          <p>{t('qrLanding.receivingFinalDesc')}</p>
          <Link to="/login?next=/qr-payments" className="qr-landing-cta qr-landing-cta--primary">
            {t('qrLanding.receivingCta')}
            <ArrowRight size={18} aria-hidden="true" />
          </Link>
        </section>
      </main>
    </PageShell>
  );
}
