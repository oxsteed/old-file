import React from 'react';
import { ChevronDown } from 'lucide-react';

interface ProfileAccordionProps {
  id: string;
  title: string;
  /** One-line summary shown in the header while the section is closed. */
  summary: string;
  open: boolean;
  onToggle: (id: string) => void;
  children: React.ReactNode;
}

/**
 * One collapsed-by-default section of the public helper profile.
 * Single-open: the page owns `open` and closes every other section when one
 * opens. The body is only rendered while open, so a closed section costs no
 * layout and its content is not in the DOM.
 */
const ProfileAccordion: React.FC<ProfileAccordionProps> = ({
  id,
  title,
  summary,
  open,
  onToggle,
  children,
}) => (
  <div
    id={id}
    className="scroll-mt-28 overflow-hidden rounded-2xl border border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900"
  >
    <button
      type="button"
      onClick={() => onToggle(id)}
      aria-expanded={open}
      aria-controls={`${id}-panel`}
      className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left transition-colors hover:bg-gray-50 dark:hover:bg-gray-800/50" data-track="ui.fce4a1f409.1"
    >
      <span className="min-w-0">
        <span className="block text-base font-semibold text-gray-900 dark:text-white">
          {title}
        </span>
        <span className="mt-0.5 block truncate text-sm text-fg-gray-muted dark:text-gray-400">
          {summary}
        </span>
      </span>
      <ChevronDown
        className={`h-5 w-5 flex-shrink-0 text-fg-gray-muted transition-transform ${
          open ? 'rotate-180' : ''
        }`}
        aria-hidden
      />
    </button>
    {open && (
      <div
        id={`${id}-panel`}
        role="region"
        aria-label={title}
        className="border-t border-gray-200 px-5 py-5 dark:border-gray-800"
      >
        {children}
      </div>
    )}
  </div>
);

export default ProfileAccordion;
