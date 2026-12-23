// client/src/components/profileStudio/SkillChipList.jsx
//
// Profile Studio > Skills section: the helper's skills as chips (mockup).
// One chip per skill: name, years of experience, and a remove button that
// keeps the existing delete-with-undo behavior (the parent wires onRemove
// to the undo-scheduled DELETE). No endorsement count is rendered:
// GET /helper-profile/skills returns no count, and none is fabricated
// (D-1212). The category select and years field stay in the add form;
// the chip carries the category name as a hover title only.

import { useTranslation } from 'react-i18next';
import { formatSkillChipLabel } from '../../utils/profileStudio';

export default function SkillChipList({ skills = [], onRemove }) {
  const { t } = useTranslation();
  if (!Array.isArray(skills) || skills.length === 0) return null;
  const yearsUnit = t('helperDashboard.skillYearsUnit');
  return (
    <div className="flex flex-wrap gap-2 mb-4">
      {skills.map((s) => (
        <span
          key={s.id}
          title={s.category_name || undefined}
          className="inline-flex items-center gap-1.5 rounded-full border border-line-gray-700 bg-surf-gray-800 px-3 py-1.5 text-sm font-semibold text-fg-gray-strong"
        >
          {formatSkillChipLabel(s, yearsUnit)}
          <button
            type="button"
            onClick={() => onRemove?.(s.id)}
            aria-label={t('helperDashboard.delete')}
            className="ml-1 text-fg-gray-muted hover:text-fg-red-muted text-base leading-none" data-track="ui.500dbb0b94.1"
          >
            ×
          </button>
        </span>
      ))}
    </div>
  );
}
