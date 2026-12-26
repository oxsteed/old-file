import React from 'react';

interface ProfileEmptyStateProps {
  title: string;
  body: string;
  actionLabel?: string;
  onAction?: () => void;
}

/**
 * Honest empty state for a profile section: says what is missing and offers
 * the next step (usually Message) instead of rendering blank.
 */
const ProfileEmptyState: React.FC<ProfileEmptyStateProps> = ({
  title,
  body,
  actionLabel,
  onAction,
}) => (
  <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-4 py-5 text-center dark:border-gray-700 dark:bg-gray-900/50">
    <p className="font-medium text-gray-900 dark:text-gray-200">{title}</p>
    <p className="mt-1 text-sm text-fg-gray-muted dark:text-gray-400">{body}</p>
    {actionLabel && onAction && (
      <button
        type="button"
        onClick={onAction}
        className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-solid-brand px-4 py-2 text-sm font-semibold text-on-solid transition-colors hover:bg-solid-brand-hover" data-track="ui.fe5c758171.1"
      >
        {actionLabel}
      </button>
    )}
  </div>
);

export default ProfileEmptyState;
