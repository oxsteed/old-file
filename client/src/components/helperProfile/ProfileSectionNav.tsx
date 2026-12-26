import React from 'react';
import { useTranslation } from 'react-i18next';

export interface ProfileSectionNavItem {
  id: string;
  label: string;
  /** Shown as "Label (N)" when set; omitted when the section has no count. */
  count?: number | null;
}

interface ProfileSectionNavProps {
  items: ProfileSectionNavItem[];
  /** The section currently open in the accordion, if any. */
  openId: string | null;
  /** Opens the section and scrolls to it. */
  onSelect: (id: string) => void;
}

/**
 * Section nav chips for the public helper profile. Sticky below the navbar;
 * tapping a chip opens its accordion section and scrolls to it.
 */
const ProfileSectionNav: React.FC<ProfileSectionNavProps> = ({ items, openId, onSelect }) => {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <nav
      aria-label={t('helperProfile.redesign.nav.aria')}
      className="sticky top-[61px] z-30 rounded-2xl border border-gray-200 bg-white/95 px-2 py-2 shadow-sm backdrop-blur dark:border-gray-800 dark:bg-gray-900/95"
    >
      <div className="flex gap-1.5 overflow-x-auto">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            aria-pressed={openId === item.id}
            className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
              openId === item.id
                ? 'bg-solid-brand text-on-solid'
                : 'text-fg-gray hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800'
            }`} data-track="ui.5e7ac57b7d.1"
          >
            {item.label}
            {item.count != null ? ` (${item.count})` : ''}
          </button>
        ))}
      </div>
    </nav>
  );
};

export default ProfileSectionNav;
