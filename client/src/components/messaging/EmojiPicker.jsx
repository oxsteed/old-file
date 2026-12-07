import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EMOJI_CATEGORIES } from './msgComposerUtils';

/**
 * Slice C (msg 21): emoji picker. Inserts the picked emoji at the caret;
 * the composer owns the textarea and the caret math.
 */
export default function EmojiPicker({ onInsert, onClose }) {
  const { t } = useTranslation();
  const [categoryId, setCategoryId] = useState(EMOJI_CATEGORIES[0].id);
  const category = EMOJI_CATEGORIES.find((item) => item.id === categoryId)
    || EMOJI_CATEGORIES[0];

  return (
    <div className="msg-composer-popover" role="dialog" aria-label={t('msgComposer.emojiPickerTitle')}>
      <div className="msg-composer-popover-head">
        <strong>{t('msgComposer.emojiPickerTitle')}</strong>
        <button type="button" onClick={onClose} aria-label={t('common.close')} data-track="ui.9e8245c20e.1">
          ×
        </button>
      </div>
      <div className="msg-composer-tabs" role="tablist" aria-label={t('msgComposer.emojiCategories')}>
        {EMOJI_CATEGORIES.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={categoryId === item.id}
            className={categoryId === item.id ? 'active' : ''}
            onClick={() => setCategoryId(item.id)} data-track="ui.9e8245c20e.2"
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="msg-composer-emoji-grid">
        {category.emojis.map((emoji) => (
          <button
            key={emoji}
            type="button"
            className="msg-composer-emoji"
            onClick={() => onInsert(emoji)}
            aria-label={t('msgComposer.insertEmoji', { emoji })} data-track="ui.9e8245c20e.3"
          >
            {emoji}
          </button>
        ))}
      </div>
    </div>
  );
}
