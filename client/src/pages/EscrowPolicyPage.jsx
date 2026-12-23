import { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { DollarSign, ChevronDown, ChevronUp, AlertCircle, Lock, CheckCircle } from 'lucide-react';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import { SuggestDropdown } from '../components/SuggestDropdown';


export default function EscrowPolicyPage() {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedFAQ, setExpandedFAQ] = useState(null);
  const [acceptanceChecked, setAcceptanceChecked] = useState(false);
  const [showSignature, setShowSignature] = useState(false);
  const [signature, setSignature] = useState('');
  const [signatureSubmitted, setSignatureSubmitted] = useState(false);

  const pk = (suffix) => `escrowPolicy.${suffix}`;

  const escrowTimeline = [
    { stage: 1, label: t(pk('timeline.authorized')), time: 'Day 0', desc: t(pk('timeline.authorizedDesc')) },
    { stage: 2, label: t(pk('timeline.completed')), time: 'Day 0', desc: t(pk('timeline.completedDesc')) },
    { stage: 3, label: t(pk('timeline.released')), time: '3 business days', desc: t(pk('timeline.releasedDesc')) },
    { stage: 4, label: t(pk('timeline.received')), time: '5-7 business days', desc: t(pk('timeline.receivedDesc')) },
  ];

  const faqs = [
    {
      q: t(pk('faq.q1')),
      a: t(pk('faq.a1')),
    },
    {
      q: t(pk('faq.q2')),
      a: t(pk('faq.a2')),
    },
    {
      q: t(pk('faq.q3')),
      a: t(pk('faq.a3')),
    },
    {
      q: t(pk('faq.q4')),
      a: t(pk('faq.a4')),
    },
    {
      q: t(pk('faq.q5')),
      a: t(pk('faq.a5')),
    },
    {
      q: t(pk('faq.q6')),
      a: t(pk('faq.a6')),
    },
    {
      q: t(pk('faq.q7')),
      a: t(pk('faq.a7')),
    },
    {
      q: t(pk('faq.q8')),
      a: t(pk('faq.a8')),
    },
  ];

  const normalizedQuery = searchQuery.trim().toLowerCase();

  // Typeahead items for the in-page search: every section heading.
  const sectionSuggestItems = useMemo(
    () => [
      { id: 'mechanism', title: t(pk('sections.mechanism')) },
      { id: 'authorization', title: t(pk('sections.authorization')) },
      { id: 'ownership', title: t(pk('sections.ownership')) },
      { id: 'liability', title: t(pk('sections.liability')) },
      { id: 'release', title: t(pk('sections.release')) },
      { id: 'timeline', title: t(pk('sections.timeline')) },
      { id: 'faqs', title: t(pk('sections.faqs')) },
    ],
    [t]
  );

  const handleSectionSelect = (item) => {
    setSearchQuery(item.title || '');
    if (item.id) {
      document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const highlightText = (text) => {
    if (!normalizedQuery || !text) return text;
    const parts = text.split(new RegExp(`(${normalizedQuery})`, 'gi'));
    return parts.map((part, i) =>
      part.toLowerCase() === normalizedQuery ? (
        <mark key={i} className="bg-yellow-500/40 text-fg-yellow-strong font-semibold">
          {part}
        </mark>
      ) : (
        part
      )
    );
  };

  const handleSignatureSubmit = async (e) => {
    e.preventDefault();
    if (!signature.trim()) return;
    console.log('E-signature accepted for escrow policy:', { timestamp: new Date().toISOString(), signature });
    setSignatureSubmitted(true);
    setTimeout(() => {
      setShowSignature(false);
      setSignature('');
    }, 3000);
  };

  return (
    <PageShell>
      <PageMeta
        title={t(pk('title'))}
        description={t(pk('description'))}
      />

      <div className="min-h-screen bg-gradient-to-br from-surf-gray-950 via-surf-gray-900 to-surf-gray-950 text-fg-gray flex flex-col">
        {/* Hero Section */}
        <div className="bg-gradient-to-r from-emerald-600/20 via-emerald-500/10 to-transparent border-b border-line-gray-800">
          <div className="max-w-4xl mx-auto px-4 py-12 flex items-start gap-6">
            <div className="bg-emerald-500/20 p-4 rounded-xl shrink-0">
              <Lock className="w-10 h-10 text-fg-emerald-muted" />
            </div>
            <div>
              <h1 className="text-4xl font-bold text-fg-white mb-2">{t(pk('title'))}</h1>
              <p className="text-fg-gray-muted text-lg mb-4">{t(pk('subtitle'))}</p>
              <p className="text-fg-gray-muted text-sm">{t(pk('lastUpdated'))}</p>
            </div>
          </div>
        </div>

        <div className="flex-1">
          <div className="max-w-6xl mx-auto px-4 py-12 flex gap-10 items-start">
            {/* Sidebar TOC */}
            <aside className="sticky top-20 shrink-0 w-52 max-lg:hidden">
              <p className="text-xs font-semibold text-fg-gray-muted uppercase tracking-wide mb-4">
                {t(pk('onThisPage'))}
              </p>
              <nav className="flex flex-col gap-2 text-sm">
                <a href="#mechanism" className="text-fg-gray-muted hover:text-fg-emerald-muted transition" data-track="ui.83bc429df3.1">
                  {t(pk('sections.mechanism'))}
                </a>
                <a href="#authorization" className="text-fg-gray-muted hover:text-fg-emerald-muted transition" data-track="ui.83bc429df3.2">
                  {t(pk('sections.authorization'))}
                </a>
                <a href="#ownership" className="text-fg-gray-muted hover:text-fg-emerald-muted transition" data-track="ui.83bc429df3.3">
                  {t(pk('sections.ownership'))}
                </a>
                <a href="#liability" className="text-fg-gray-muted hover:text-fg-emerald-muted transition" data-track="ui.83bc429df3.4">
                  {t(pk('sections.liability'))}
                </a>
                <a href="#release" className="text-fg-gray-muted hover:text-fg-emerald-muted transition" data-track="ui.83bc429df3.5">
                  {t(pk('sections.release'))}
                </a>
                <a href="#timeline" className="text-fg-gray-muted hover:text-fg-emerald-muted transition" data-track="ui.83bc429df3.6">
                  {t(pk('sections.timeline'))}
                </a>
                <a href="#faqs" className="text-fg-gray-muted hover:text-fg-emerald-muted transition" data-track="ui.83bc429df3.7">
                  {t(pk('sections.faqs'))}
                </a>
              </nav>
            </aside>

            {/* Main Content */}
            <div className="flex-1 min-w-0">
              {/* Search */}
              <SuggestDropdown
                id="escrow-section-search"
                className="sd-theme-dark w-full mb-10"
                items={sectionSuggestItems}
                value={searchQuery}
                onQueryChange={setSearchQuery}
                onSelect={handleSectionSelect}
                recentsKey="oxsteed_escrow_search_recents"
                placeholder={t(pk('searchPlaceholder'))}
                ariaLabel={t(pk('searchLabel'))}
              />

              {/* Section 1: Fund Holding Mechanism */}
              <section id="mechanism" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-6 flex items-center gap-3">
                  <DollarSign className="w-8 h-8 text-fg-emerald-muted" />
                  {t(pk('sections.mechanism'))}
                </h2>
                <div className="bg-surf-gray-900/50 border border-line-gray-700 rounded-lg p-6 space-y-4">
                  <p className="text-fg-gray leading-relaxed">
                    {highlightText(t(pk('mechanism.intro')))}
                  </p>
                  <div className="bg-emerald-500/5 border border-emerald-900/30 rounded p-4">
                    <p className="text-fg-gray italic">
                      {highlightText(t(pk('mechanism.keyPoint')))}
                    </p>
                  </div>
                  <p className="text-fg-gray leading-relaxed">
                    {highlightText(t(pk('mechanism.details')))}
                  </p>
                  <p className="text-fg-gray leading-relaxed">
                    {highlightText(t(pk('mechanism.stripe')))}
                  </p>
                </div>
              </section>

              {/* Section 2: Authorization */}
              <section id="authorization" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-6">
                  {t(pk('sections.authorization'))}
                </h2>
                <div className="bg-surf-gray-900/50 border border-line-gray-700 rounded-lg p-6 space-y-4">
                  <p className="text-fg-gray leading-relaxed">
                    {highlightText(t(pk('authorization.intro')))}
                  </p>
                  <div className="bg-blue-500/5 border border-blue-900/30 rounded p-4">
                    <h3 className="font-semibold text-fg-blue mb-2">
                      {t(pk('authorization.byChoosingTitle'))}
                    </h3>
                    <p className="text-fg-gray">
                      {highlightText(t(pk('authorization.byChoosingDesc')))}
                    </p>
                  </div>
                  <p className="text-fg-gray leading-relaxed">
                    {highlightText(t(pk('authorization.details')))}
                  </p>
                </div>
              </section>

              {/* Section 3: Fund Ownership */}
              <section id="ownership" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-6">
                  {t(pk('sections.ownership'))}
                </h2>
                <div className="bg-surf-gray-900/50 border border-line-gray-700 rounded-lg p-6 space-y-4">
                  <p className="text-fg-gray leading-relaxed">
                    {highlightText(t(pk('ownership.intro')))}
                  </p>
                  <ul className="space-y-3 pl-6 list-disc">
                    <li className="text-fg-gray">
                      <strong className="text-fg-emerald">{t(pk('ownership.item1'))}</strong>
                      {' - '}
                      {highlightText(t(pk('ownership.item1Desc')))}
                    </li>
                    <li className="text-fg-gray">
                      <strong className="text-fg-emerald">{t(pk('ownership.item2'))}</strong>
                      {' - '}
                      {highlightText(t(pk('ownership.item2Desc')))}
                    </li>
                    <li className="text-fg-gray">
                      <strong className="text-fg-emerald">{t(pk('ownership.item3'))}</strong>
                      {' - '}
                      {highlightText(t(pk('ownership.item3Desc')))}
                    </li>
                  </ul>
                  <div className="bg-yellow-500/5 border border-yellow-900/30 rounded p-4">
                    <p className="text-fg-yellow-strong font-semibold mb-2">
                      {t(pk('ownership.disclaimerTitle'))}
                    </p>
                    <p className="text-fg-gray text-sm">
                      {highlightText(t(pk('ownership.disclaimerDesc')))}
                    </p>
                  </div>
                </div>
              </section>

              {/* Section 4: OxSteed Liability */}
              <section id="liability" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-6 flex items-center gap-3">
                  <AlertCircle className="w-8 h-8 text-fg-yellow-muted" />
                  {t(pk('sections.liability'))}
                </h2>
                <div className="bg-yellow-500/5 border border-yellow-900/30 rounded-lg p-6 space-y-4">
                  <p className="text-fg-gray leading-relaxed">
                    {highlightText(t(pk('liability.intro')))}
                  </p>
                  <div className="bg-surf-gray-900/50 rounded p-4 border border-line-gray-700">
                    <h3 className="font-semibold text-fg-white mb-2">
                      {t(pk('liability.serviceInterruptionTitle'))}
                    </h3>
                    <p className="text-fg-gray">
                      {highlightText(t(pk('liability.serviceInterruptionDesc')))}
                    </p>
                  </div>
                  <div className="bg-surf-gray-900/50 rounded p-4 border border-line-gray-700">
                    <h3 className="font-semibold text-fg-white mb-2">
                      {t(pk('liability.securityTitle'))}
                    </h3>
                    <p className="text-fg-gray">
                      {highlightText(t(pk('liability.securityDesc')))}
                    </p>
                  </div>
                  <div className="bg-surf-gray-900/50 rounded p-4 border border-line-gray-700">
                    <h3 className="font-semibold text-fg-white mb-2">
                      {t(pk('liability.recoveryTitle'))}
                    </h3>
                    <p className="text-fg-gray">
                      {highlightText(t(pk('liability.recoveryDesc')))}
                    </p>
                  </div>
                </div>
              </section>

              {/* Section 5: Release & Refunds */}
              <section id="release" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-6 flex items-center gap-3">
                  <CheckCircle className="w-8 h-8 text-fg-emerald-muted" />
                  {t(pk('sections.release'))}
                </h2>
                <div className="space-y-6">
                  <div className="bg-surf-gray-900/50 border border-line-gray-700 rounded-lg p-6">
                    <h3 className="text-lg font-semibold text-fg-white mb-4">
                      {t(pk('release.jobCompletionTitle'))}
                    </h3>
                    <p className="text-fg-gray mb-4">
                      {highlightText(t(pk('release.jobCompletionDesc')))}
                    </p>
                    <div className="bg-emerald-500/5 border border-emerald-900/30 rounded p-4">
                      <p className="text-fg-emerald-strong font-semibold">
                        {highlightText(t(pk('release.timeline')))}
                      </p>
                    </div>
                  </div>

                  <div className="bg-surf-gray-900/50 border border-line-gray-700 rounded-lg p-6">
                    <h3 className="text-lg font-semibold text-fg-white mb-4">
                      {t(pk('release.refundTitle'))}
                    </h3>
                    <p className="text-fg-gray mb-4">
                      {highlightText(t(pk('release.refundDesc')))}
                    </p>
                    <div className="bg-blue-500/5 border border-blue-900/30 rounded p-4">
                      <p className="text-fg-gray">
                        <strong className="text-fg-blue">{t(pk('release.processingTime'))}:</strong>
                        {' '}
                        {highlightText(t(pk('release.processingTimeDesc')))}
                      </p>
                    </div>
                  </div>

                  <div className="bg-surf-gray-900/50 border border-line-gray-700 rounded-lg p-6">
                    <h3 className="text-lg font-semibold text-fg-white mb-4">
                      {t(pk('release.disputeTitle'))}
                    </h3>
                    <p className="text-fg-gray">
                      {highlightText(t(pk('release.disputeDesc')))}
                    </p>
                  </div>
                </div>
              </section>

              {/* Section 6: Important Notices */}
              <section id="timeline" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-8">
                  {t(pk('sections.timeline'))}
                </h2>
                <div className="relative">
                  <div className="space-y-8">
                    {escrowTimeline.map((item, index) => (
                      <div key={item.stage} className="flex gap-6 items-start">
                        <div className="flex flex-col items-center">
                          <div className="w-12 h-12 bg-solid-emerald rounded-full flex items-center justify-center font-bold text-on-solid relative z-10">
                            {item.stage}
                          </div>
                          {index < escrowTimeline.length - 1 && (
                            <div className="w-1 h-16 bg-gradient-to-b from-emerald-600 to-surf-gray-700 mt-2" />
                          )}
                        </div>
                        <div className="pt-2 flex-1">
                          <div className="flex items-center gap-2 mb-2">
                            <h3 className="text-lg font-semibold text-fg-white">{item.label}</h3>
                            <span className="text-xs bg-surf-gray-700 px-2 py-1 rounded text-fg-gray">
                              {item.time}
                            </span>
                          </div>
                          <p className="text-fg-gray-muted">{item.desc}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Additional Important Notices */}
                <div className="mt-8 space-y-4">
                  <div className="bg-red-500/5 border border-red-900/30 rounded-lg p-6">
                    <h3 className="text-lg font-semibold text-fg-red mb-2">
                      {t(pk('notices.chargebackTitle'))}
                    </h3>
                    <p className="text-fg-gray mb-3">
                      {highlightText(t(pk('notices.chargebackDesc')))}
                    </p>
                    <p className="text-fg-gray-muted text-sm">
                      {highlightText(t(pk('notices.chargebackFee')))}
                    </p>
                  </div>

                  <div className="bg-purple-500/5 border border-purple-900/30 rounded-lg p-6">
                    <h3 className="text-lg font-semibold text-fg-purple mb-2">
                      {t(pk('notices.legalHoldTitle'))}
                    </h3>
                    <p className="text-fg-gray">
                      {highlightText(t(pk('notices.legalHoldDesc')))}
                    </p>
                  </div>
                </div>
              </section>

              {/* Section 7: FAQs */}
              <section id="faqs" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-8">
                  {t(pk('sections.faqs'))}
                </h2>
                <div className="space-y-4">
                  {faqs.map((faq, index) => (
                    <div
                      key={index}
                      className="bg-surf-gray-900/50 border border-line-gray-700 rounded-lg overflow-hidden hover:border-line-gray-600 transition"
                    >
                      <button
                        onClick={() => setExpandedFAQ(expandedFAQ === index ? null : index)}
                        className="w-full px-6 py-4 flex items-center justify-between hover:bg-surf-gray-800/50 transition text-left" data-track="ui.83bc429df3.8"
                      >
                        <h4 className="font-semibold text-fg-white">
                          {highlightText(faq.q)}
                        </h4>
                        {expandedFAQ === index ? (
                          <ChevronUp className="w-5 h-5 text-fg-gray-muted shrink-0" />
                        ) : (
                          <ChevronDown className="w-5 h-5 text-fg-gray-muted shrink-0" />
                        )}
                      </button>
                      {expandedFAQ === index && (
                        <div className="px-6 py-4 bg-surf-gray-950/50 border-t border-line-gray-700 text-fg-gray">
                          {highlightText(faq.a)}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              {/* Acceptance Section */}
              <section className="mb-12 bg-emerald-500/5 border border-emerald-900/30 rounded-lg p-8">
                <h2 className="text-2xl font-bold text-fg-white mb-6">
                  {t(pk('acceptance.title'))}
                </h2>
                <div className="space-y-4">
                  <p className="text-fg-gray">
                    {highlightText(t(pk('acceptance.intro')))}
                  </p>

                  <label className="flex items-start gap-3 p-4 bg-surf-gray-900/50 border border-line-gray-700 rounded-lg hover:bg-surf-gray-900 transition cursor-pointer">
                    <input
                      type="checkbox"
                      checked={acceptanceChecked}
                      onChange={(e) => setAcceptanceChecked(e.target.checked)}
                      className="w-5 h-5 rounded border-line-gray-600 text-emerald-600 focus:ring-2 focus:ring-line-emerald-400 mt-0.5" data-track="ui.83bc429df3.9"
                    />
                    <span className="text-fg-gray">
                      {highlightText(t(pk('acceptance.checkbox')))}
                    </span>
                  </label>

                  {acceptanceChecked && !showSignature && (
                    <button
                      onClick={() => setShowSignature(true)}
                      className="px-6 py-3 bg-solid-emerald hover:bg-solid-emerald-hover text-on-solid rounded-lg font-semibold transition w-full" data-track="ui.83bc429df3.10"
                    >
                      {t(pk('acceptance.signBtn'))}
                    </button>
                  )}

                  {showSignature && (
                    <form onSubmit={handleSignatureSubmit} className="space-y-4 p-6 bg-surf-gray-800/50 rounded-lg border border-line-gray-700" data-track="ui.83bc429df3.11">
                      <div>
                        <label className="block text-sm font-medium text-fg-gray mb-2">
                          {t(pk('acceptance.form.signature'))}
                        </label>
                        <input
                          type="text"
                          required
                          value={signature}
                          onChange={(e) => setSignature(e.target.value)}
                          placeholder={t(pk('acceptance.form.signaturePlaceholder'))}
                          className="w-full px-4 py-3 bg-surf-gray-900 border border-line-gray-600 rounded text-fg-gray-strong focus:outline-none focus:border-line-emerald-400 font-serif text-lg"
                        />
                      </div>
                      <p className="text-xs text-fg-gray-muted">
                        {t(pk('acceptance.form.signatureNote'))}
                      </p>
                      <div className="flex gap-3">
                        <button
                          type="submit"
                          className="px-6 py-2 bg-solid-emerald hover:bg-solid-emerald-hover text-on-solid rounded font-semibold transition" data-track="ui.83bc429df3.12"
                        >
                          {t(pk('acceptance.form.submit'))}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowSignature(false)}
                          className="px-6 py-2 bg-surf-gray-700 hover:bg-surf-gray-600 text-fg-white rounded font-semibold transition" data-track="ui.83bc429df3.13"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    </form>
                  )}

                  {signatureSubmitted && (
                    <div className="p-4 bg-green-500/10 border border-green-600/30 rounded-lg">
                      <p className="text-fg-green font-semibold">
                        {t(pk('acceptance.successMsg'))}
                      </p>
                      <p className="text-fg-gray-muted text-sm mt-2">
                        {highlightText(t(pk('acceptance.successDesc')))}
                      </p>
                    </div>
                  )}
                </div>
              </section>

              {/* Contact Support */}
              <div className="bg-emerald-500/5 border border-emerald-900/30 rounded-lg p-6">
                <p className="text-fg-gray mb-4">
                  {t(pk('contactSupport.intro'))}
                </p>
                <a
                  href="/support/escalation"
                  className="inline-block px-6 py-3 bg-solid-emerald hover:bg-solid-emerald-hover text-on-solid rounded-lg font-semibold transition" data-track="ui.83bc429df3.14"
                >
                  {t(pk('contactSupport.btn'))}
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
