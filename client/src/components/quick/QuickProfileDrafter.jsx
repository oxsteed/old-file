import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Sparkles } from 'lucide-react';
import { QuickTextBox } from './QuickCompose';
import { suggestQuickFields } from '../../api/quickCompose';
import { CAT_BY_ID, categoryI18nKey } from '../../constants/jobCategories';
import './QuickCompose.css';

/**
 * Quick create Q6 part B: "Describe what you do" drafts the headline and bio
 * and suggests skills. Nothing is saved here: the drafted text lands in the
 * normal fields for the helper to edit and save.
 */
export default function QuickProfileDrafter({ hasExisting, onDraft, onPickSkill }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [skills, setSkills] = useState([]);
  const [done, setDone] = useState(false);

  const draft = async () => {
    if (text.trim().length < 20) return;
    if (hasExisting && typeof window !== 'undefined' && !window.confirm(t('quickProfile.replaceConfirm'))) return;
    setBusy(true);
    try {
      const { fields } = await suggestQuickFields('helperProfile', text);
      onDraft({
        profile_headline: String(fields.profile_headline || '').slice(0, 280),
        bio_long: String(fields.bio_long || text).slice(0, 1500),
      });
      setSkills((fields.categories || []).filter((id) => CAT_BY_ID[id] && id !== 'other').slice(0, 6));
      setDone(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="qc-composer qc-profile-drafter">
      <QuickTextBox id="qc-profile-describe" label={t('quickProfile.label')} value={text} onChange={setText} placeholder={t('quickProfile.placeholder')} minLength={20} maxLength={1500} />
      <div className="qc-compose-actions">
        <span className="qc-hint-line">{t('quickProfile.hint')}</span>
        <button type="button" className="qc-btn qc-btn-primary" disabled={busy || text.trim().length < 20} onClick={draft} data-track="ui.dbc13ed39f.1">
          {busy ? <Loader2 size={15} className="qc-spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />} {t('quickProfile.draft')}
        </button>
      </div>
      {done && <p className="qc-hint-line ok" role="status">{t('quickProfile.drafted')}</p>}
      {skills.length > 0 && (
        <div className="qc-field">
          <span className="qc-label">{t('quickProfile.suggestedSkills')}</span>
          <div className="qc-chips">
            {skills.map((id) => {
              const label = t(`postJob.categories.${categoryI18nKey(id)}`, { defaultValue: CAT_BY_ID[id].name });
              return <button key={id} type="button" className="qc-chip" onClick={() => onPickSkill(label)} data-track="ui.dbc13ed39f.2">+ {label}</button>;
            })}
          </div>
        </div>
      )}
    </div>
  );
}
