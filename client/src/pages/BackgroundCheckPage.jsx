import { useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Shield, ChevronDown, ChevronUp, AlertCircle, CheckCircle, Clock } from 'lucide-react';
import PageShell from '../components/PageShell';
import PageMeta from '../components/PageMeta';
import { SuggestDropdown } from '../components/SuggestDropdown';


export default function BackgroundCheckPage() {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedFAQ, setExpandedFAQ] = useState(null);
  const [showAppealForm, setShowAppealForm] = useState(false);
  const [appealForm, setAppealForm] = useState({
    email: '',
    reason: '',
    evidence: ''
  });
  const [appealSubmitted, setAppealSubmitted] = useState(false);

  const pk = (suffix) => `backgroundCheck.${suffix}`;

  const disqualifyingFactors = [
    { id: 1, crime: t(pk('disqualifying.violent')), examples: '1st or 2nd degree murder, assault, aggravated assault' },
    { id: 2, crime: t(pk('disqualifying.sexual')), examples: 'Sexual assault, child sexual abuse, indecent exposure' },
    { id: 3, crime: t(pk('disqualifying.felony')), examples: 'Any felony within the past 7 years' },
    { id: 4, crime: t(pk('disqualifying.sex_offender')), examples: 'Registered sex offender in any jurisdiction' },
    { id: 5, crime: t(pk('disqualifying.theft')), examples: 'Theft, burglary, robbery within past 5 years' },
    { id: 6, crime: t(pk('disqualifying.drugs')), examples: 'Drug trafficking, distribution (any timeline)' },
    { id: 7, crime: t(pk('disqualifying.fraud')), examples: 'Identity theft, fraud, forgery within past 7 years' },
  ];

  const timelineSteps = [
    { step: 1, label: t(pk('timeline.submitted')), description: t(pk('timeline.submitted_desc')) },
    { step: 2, label: t(pk('timeline.initiated')), description: t(pk('timeline.initiated_desc')) },
    { step: 3, label: t(pk('timeline.received')), description: t(pk('timeline.received_desc')) },
    { step: 4, label: t(pk('timeline.result')), description: t(pk('timeline.result_desc')) },
    { step: 5, label: t(pk('timeline.appeal')), description: t(pk('timeline.appeal_desc')) },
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
  ];

  const normalizedQuery = searchQuery.trim().toLowerCase();

  // Typeahead items for the in-page search: every section heading.
  const sectionSuggestItems = useMemo(
    () => [
      { id: 'what-we-check', title: t(pk('sections.whatWeCheck')) },
      { id: 'disqualifying', title: t(pk('sections.disqualifying')) },
      { id: 'our-process', title: t(pk('sections.ourProcess')) },
      { id: 'if-denied', title: t(pk('sections.ifDenied')) },
      { id: 'appeal', title: t(pk('sections.appeal')) },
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

  const handleAppealSubmit = async (e) => {
    e.preventDefault();
    // In production, this would submit to /api/support with ticket_type: 'background_check_appeal'
    console.log('Appeal submitted:', appealForm);
    setAppealSubmitted(true);
    setTimeout(() => {
      setShowAppealForm(false);
      setAppealSubmitted(false);
      setAppealForm({ email: '', reason: '', evidence: '' });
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
        <div className="bg-gradient-to-r from-blue-600/20 via-blue-500/10 to-transparent border-b border-line-gray-800">
          <div className="max-w-4xl mx-auto px-4 py-12 flex items-start gap-6">
            <div className="bg-blue-500/20 p-4 rounded-xl shrink-0">
              <Shield className="w-10 h-10 text-fg-blue-muted" />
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
                <a href="#what-we-check" className="text-fg-gray-muted hover:text-fg-blue-muted transition" data-track="ui.ae3dbb1007.1">
                  {t(pk('sections.whatWeCheck'))}
                </a>
                <a href="#disqualifying" className="text-fg-gray-muted hover:text-fg-blue-muted transition" data-track="ui.ae3dbb1007.2">
                  {t(pk('sections.disqualifying'))}
                </a>
                <a href="#our-process" className="text-fg-gray-muted hover:text-fg-blue-muted transition" data-track="ui.ae3dbb1007.3">
                  {t(pk('sections.ourProcess'))}
                </a>
                <a href="#if-denied" className="text-fg-gray-muted hover:text-fg-blue-muted transition" data-track="ui.ae3dbb1007.4">
                  {t(pk('sections.ifDenied'))}
                </a>
                <a href="#appeal" className="text-fg-gray-muted hover:text-fg-blue-muted transition" data-track="ui.ae3dbb1007.5">
                  {t(pk('sections.appeal'))}
                </a>
                <a href="#timeline" className="text-fg-gray-muted hover:text-fg-blue-muted transition" data-track="ui.ae3dbb1007.6">
                  {t(pk('sections.timeline'))}
                </a>
                <a href="#faqs" className="text-fg-gray-muted hover:text-fg-blue-muted transition" data-track="ui.ae3dbb1007.7">
                  {t(pk('sections.faqs'))}
                </a>
              </nav>
            </aside>

            {/* Main Content */}
            <div className="flex-1 min-w-0">
              {/* Search */}
              <SuggestDropdown
                id="background-check-section-search"
                className="sd-theme-dark w-full mb-10"
                items={sectionSuggestItems}
                value={searchQuery}
                onQueryChange={setSearchQuery}
                onSelect={handleSectionSelect}
                recentsKey="oxsteed_background_check_search_recents"
                placeholder={t(pk('searchPlaceholder'))}
                ariaLabel={t(pk('searchLabel'))}
              />

              {/* Section 1: What We Check */}
              <section id="what-we-check" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-6 flex items-center gap-3">
                  <CheckCircle className="w-8 h-8 text-fg-blue-muted" />
                  {t(pk('sections.whatWeCheck'))}
                </h2>
                <div className="prose prose-invert max-w-none space-y-4">
                  <p className="text-fg-gray leading-relaxed">
                    {highlightText(t(pk('whatWeCheck.intro')))}
                  </p>
                  <ul className="space-y-3 pl-6">
                    <li className="text-fg-gray">
                      <strong className="text-fg-blue">{t(pk('whatWeCheck.item1'))}</strong>
                      {' - '}
                      {highlightText(t(pk('whatWeCheck.item1_desc')))}
                    </li>
                    <li className="text-fg-gray">
                      <strong className="text-fg-blue">{t(pk('whatWeCheck.item2'))}</strong>
                      {' - '}
                      {highlightText(t(pk('whatWeCheck.item2_desc')))}
                    </li>
                    <li className="text-fg-gray">
                      <strong className="text-fg-blue">{t(pk('whatWeCheck.item3'))}</strong>
                      {' - '}
                      {highlightText(t(pk('whatWeCheck.item3_desc')))}
                    </li>
                    <li className="text-fg-gray">
                      <strong className="text-fg-blue">{t(pk('whatWeCheck.item4'))}</strong>
                      {' - '}
                      {highlightText(t(pk('whatWeCheck.item4_desc')))}
                    </li>
                  </ul>
                </div>
              </section>

              {/* Section 2: Disqualifying Factors */}
              <section id="disqualifying" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-6 flex items-center gap-3">
                  <AlertCircle className="w-8 h-8 text-fg-red-muted" />
                  {t(pk('sections.disqualifying'))}
                </h2>
                <div className="bg-red-500/5 border border-red-900/30 rounded-lg p-6 mb-8">
                  <p className="text-fg-gray mb-6">
                    {highlightText(t(pk('disqualifying.intro')))}
                  </p>
                  <div className="space-y-4">
                    {disqualifyingFactors.map((factor) => (
                      <div
                        key={factor.id}
                        className="bg-surf-gray-900/50 border border-line-gray-700 rounded p-4 hover:border-line-red-500/65 transition"
                      >
                        <div className="flex items-start gap-3">
                          <div className="w-2 h-2 bg-red-400 rounded-full mt-2 shrink-0" />
                          <div className="flex-1">
                            <h4 className="font-semibold text-fg-white mb-1">
                              {highlightText(factor.crime)}
                            </h4>
                            <p className="text-sm text-fg-gray-muted">
                              {t(pk('disqualifying.examples'))}: {highlightText(factor.examples)}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="bg-blue-500/5 border border-blue-900/30 rounded-lg p-4">
                  <p className="text-sm text-fg-gray">
                    <strong>{t(pk('disqualifying.note'))}:</strong> {highlightText(t(pk('disqualifying.noteDesc')))}
                  </p>
                </div>
              </section>

              {/* Section 3: Our Process */}
              <section id="our-process" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-6 flex items-center gap-3">
                  <Clock className="w-8 h-8 text-fg-green-muted" />
                  {t(pk('sections.ourProcess'))}
                </h2>
                <div className="bg-surf-gray-900/50 border border-line-gray-700 rounded-lg p-6 mb-6">
                  <p className="text-fg-gray mb-4">{highlightText(t(pk('process.intro')))}</p>
                  <ol className="space-y-4 pl-6 list-decimal">
                    <li className="text-fg-gray">
                      <strong className="text-fg-green">{t(pk('process.step1'))}</strong>
                      {' - '}
                      {highlightText(t(pk('process.step1_desc')))}
                    </li>
                    <li className="text-fg-gray">
                      <strong className="text-fg-green">{t(pk('process.step2'))}</strong>
                      {' - '}
                      {highlightText(t(pk('process.step2_desc')))}
                    </li>
                    <li className="text-fg-gray">
                      <strong className="text-fg-green">{t(pk('process.step3'))}</strong>
                      {' - '}
                      {highlightText(t(pk('process.step3_desc')))}
                    </li>
                    <li className="text-fg-gray">
                      <strong className="text-fg-green">{t(pk('process.step4'))}</strong>
                      {' - '}
                      {highlightText(t(pk('process.step4_desc')))}
                    </li>
                  </ol>
                </div>
              </section>

              {/* Section 4: If Denied */}
              <section id="if-denied" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-6">
                  {t(pk('sections.ifDenied'))}
                </h2>
                <div className="space-y-6">
                  <div className="bg-surf-gray-900/50 border border-yellow-900/30 rounded-lg p-6">
                    <h3 className="text-xl font-semibold text-fg-yellow mb-4">
                      {t(pk('ifDenied.adverseNotice'))}
                    </h3>
                    <p className="text-fg-gray mb-4">
                      {highlightText(t(pk('ifDenied.adverseIntro')))}
                    </p>
                    <div className="bg-surf-gray-800/50 rounded p-4 my-4 border-l-4 border-line-yellow-400">
                      <p className="text-fg-gray italic mb-2">
                        {t(pk('ifDenied.adverseExample'))}
                      </p>
                      <p className="text-fg-gray-muted text-sm">
                        {highlightText(t(pk('ifDenied.adverseNote')))}
                      </p>
                    </div>
                  </div>

                  <div className="bg-surf-gray-900/50 border border-line-gray-700 rounded-lg p-6">
                    <h3 className="text-lg font-semibold text-fg-white mb-4">
                      {t(pk('ifDenied.disputeTitle'))}
                    </h3>
                    <p className="text-fg-gray mb-4">
                      {highlightText(t(pk('ifDenied.disputeDesc')))}
                    </p>
                    <a
                      href="https://www.checkr.com"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-block px-4 py-2 bg-solid-blue hover:bg-solid-blue-hover text-on-solid rounded font-semibold transition" data-track="ui.ae3dbb1007.8"
                    >
                      {t(pk('ifDenied.viewCheckr'))}
                    </a>
                  </div>
                </div>
              </section>

              {/* Section 5: Appeal Process */}
              <section id="appeal" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-6">
                  {t(pk('sections.appeal'))}
                </h2>
                <div className="bg-surf-gray-900/50 border border-line-gray-700 rounded-lg p-6 mb-6">
                  <p className="text-fg-gray mb-6">
                    {highlightText(t(pk('appeal.intro')))}
                  </p>
                  <ol className="space-y-4 pl-6 list-decimal mb-6">
                    <li className="text-fg-gray">
                      <strong className="text-fg-blue">{t(pk('appeal.step1'))}</strong>
                      {' - '}
                      {highlightText(t(pk('appeal.step1_desc')))}
                    </li>
                    <li className="text-fg-gray">
                      <strong className="text-fg-blue">{t(pk('appeal.step2'))}</strong>
                      {' - '}
                      {highlightText(t(pk('appeal.step2_desc')))}
                    </li>
                    <li className="text-fg-gray">
                      <strong className="text-fg-blue">{t(pk('appeal.step3'))}</strong>
                      {' - '}
                      {highlightText(t(pk('appeal.step3_desc')))}
                    </li>
                    <li className="text-fg-gray">
                      <strong className="text-fg-blue">{t(pk('appeal.step4'))}</strong>
                      {' - '}
                      {highlightText(t(pk('appeal.step4_desc')))}
                    </li>
                  </ol>

                  {!showAppealForm && !appealSubmitted && (
                    <button
                      onClick={() => setShowAppealForm(true)}
                      className="px-6 py-3 bg-solid-blue hover:bg-solid-blue-hover text-on-solid rounded-lg font-semibold transition" data-track="ui.ae3dbb1007.9"
                    >
                      {t(pk('appeal.submitBtn'))}
                    </button>
                  )}

                  {showAppealForm && (
                    <form onSubmit={handleAppealSubmit} className="mt-6 space-y-4 p-6 bg-surf-gray-800/50 rounded-lg border border-line-gray-700" data-track="ui.ae3dbb1007.10">
                      <div>
                        <label className="block text-sm font-medium text-fg-gray mb-2">
                          {t(pk('appeal.form.email'))}
                        </label>
                        <input
                          type="email"
                          required
                          value={appealForm.email}
                          onChange={(e) => setAppealForm({ ...appealForm, email: e.target.value })}
                          className="w-full px-3 py-2 bg-surf-gray-900 border border-line-gray-600 rounded text-fg-gray-strong focus:outline-none focus:border-line-blue-400"
                          placeholder="your@email.com"
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-fg-gray mb-2">
                          {t(pk('appeal.form.reason'))}
                        </label>
                        <textarea
                          required
                          value={appealForm.reason}
                          onChange={(e) => setAppealForm({ ...appealForm, reason: e.target.value })}
                          className="w-full px-3 py-2 bg-surf-gray-900 border border-line-gray-600 rounded text-fg-gray-strong focus:outline-none focus:border-line-blue-400 resize-none"
                          rows="4"
                          placeholder={t(pk('appeal.form.reasonPlaceholder'))}
                        />
                      </div>
                      <div>
                        <label className="block text-sm font-medium text-fg-gray mb-2">
                          {t(pk('appeal.form.evidence'))} ({t('common.optional')})
                        </label>
                        <textarea
                          value={appealForm.evidence}
                          onChange={(e) => setAppealForm({ ...appealForm, evidence: e.target.value })}
                          className="w-full px-3 py-2 bg-surf-gray-900 border border-line-gray-600 rounded text-fg-gray-strong focus:outline-none focus:border-line-blue-400 resize-none"
                          rows="4"
                          placeholder={t(pk('appeal.form.evidencePlaceholder'))}
                        />
                      </div>
                      <div className="flex gap-3">
                        <button
                          type="submit"
                          className="px-6 py-2 bg-solid-blue hover:bg-solid-blue-hover text-on-solid rounded font-semibold transition" data-track="ui.ae3dbb1007.11"
                        >
                          {t(pk('appeal.form.submit'))}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowAppealForm(false)}
                          className="px-6 py-2 bg-surf-gray-700 hover:bg-surf-gray-600 text-fg-white rounded font-semibold transition" data-track="ui.ae3dbb1007.12"
                        >
                          {t('common.cancel')}
                        </button>
                      </div>
                    </form>
                  )}

                  {appealSubmitted && (
                    <div className="mt-6 p-4 bg-green-500/10 border border-green-600/30 rounded-lg">
                      <p className="text-fg-green font-semibold">
                        {t(pk('appeal.successMsg'))}
                      </p>
                      <p className="text-fg-gray-muted text-sm mt-2">
                        {highlightText(t(pk('appeal.successDesc')))}
                      </p>
                    </div>
                  )}
                </div>
              </section>

              {/* Section 6: Timeline */}
              <section id="timeline" className="mb-12">
                <h2 className="text-3xl font-bold text-fg-white mb-8">
                  {t(pk('sections.timeline'))}
                </h2>
                <div className="relative">
                  <div className="space-y-8">
                    {timelineSteps.map((item, index) => (
                      <div key={item.step} className="flex gap-6 items-start">
                        <div className="flex flex-col items-center">
                          <div className="w-12 h-12 bg-solid-blue rounded-full flex items-center justify-center font-bold text-on-solid relative z-10">
                            {item.step}
                          </div>
                          {index < timelineSteps.length - 1 && (
                            <div className="w-1 h-16 bg-gradient-to-b from-blue-600 to-surf-gray-700 mt-2" />
                          )}
                        </div>
                        <div className="pt-2">
                          <h3 className="text-lg font-semibold text-fg-white mb-2">{item.label}</h3>
                          <p className="text-fg-gray-muted">{item.description}</p>
                        </div>
                      </div>
                    ))}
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
                        className="w-full px-6 py-4 flex items-center justify-between hover:bg-surf-gray-800/50 transition text-left" data-track="ui.ae3dbb1007.13"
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

              {/* Contact Support */}
              <div className="bg-blue-500/5 border border-blue-900/30 rounded-lg p-6 mt-12">
                <p className="text-fg-gray mb-4">
                  {t(pk('contactSupport.intro'))}
                </p>
                <a
                  href="/support/escalation"
                  className="inline-block px-6 py-3 bg-solid-blue hover:bg-solid-blue-hover text-on-solid rounded-lg font-semibold transition" data-track="ui.ae3dbb1007.14"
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
