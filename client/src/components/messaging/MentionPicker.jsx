import { useTranslation } from 'react-i18next';

/**
 * Slice C (msg 27): @mention member picker. The composer owns the query
 * detection and the caret math; this list only renders the filtered
 * members and reports the pick.
 */
export default function MentionPicker({ members, activeIndex = 0, onSelect, onClose }) {
  const { t } = useTranslation();
  if (!members?.length) return null;
  return (
    <div className="msg-composer-popover" role="listbox" aria-label={t('msgComposer.mentionPickerTitle')}>
      <div className="msg-composer-popover-head">
        <strong>{t('msgComposer.mentionPickerTitle')}</strong>
        <button type="button" onClick={onClose} aria-label={t('common.close')} data-track="ui.c6ad4daeb3.1">
          ×
        </button>
      </div>
      <ul className="msg-composer-mention-list">
        {members.map((member, index) => (
          <li key={member.id}>
            <button
              type="button"
              role="option"
              aria-selected={index === activeIndex}
              className={index === activeIndex ? 'active' : ''}
              onClick={() => onSelect(member)} data-track="ui.c6ad4daeb3.2"
            >
              <span className="msg-composer-mention-avatar" aria-hidden>
                {(member.name || '?').charAt(0).toUpperCase()}
              </span>
              <span className="msg-composer-mention-name">{member.name}</span>
              <span className="msg-composer-mention-role">{member.role}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
