import React, { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { SmilePlus, X } from 'lucide-react';
import api from '../api/axios';
import toast from 'react-hot-toast';

interface Reaction {
  reaction: string;
  count: number;
  users?: { user_id: number | string; name: string }[];
  user_reacted?: boolean;
}

interface MessageReactionsProps {
  conversationId: string | number;
  messageId: string | number;
  businessId?: string | number | null;
  reactions?: Reaction[];
  onReactionsUpdate?: (reactions: Reaction[]) => void;
}

const REACTION_EMOJI: Record<string, string> = {
  thumbs_up: '👍',
  heart: '❤️',
  laugh: '😂',
  sad: '😢',
  angry: '😠',
  wow: '😮',
};

const REACTION_KEYS = Object.keys(REACTION_EMOJI);

export default function MessageReactions({
  conversationId,
  messageId,
  businessId = null,
  reactions = [],
  onReactionsUpdate,
}: MessageReactionsProps) {
  const { t } = useTranslation();
  const reactionPath=businessId?"/businesses/"+businessId+"/messages/"+conversationId+"/messages/"+messageId+"/reactions":"/messages/conversations/"+conversationId+"/"+messageId+"/reactions";
  const [showPicker, setShowPicker] = useState(false);
  const [loading, setLoading] = useState(false);
  const pickerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showPicker) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowPicker(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [showPicker]);

  // Close picker when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setShowPicker(false);
      }
    };
    if (showPicker) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showPicker]);

  const handleAddReaction = async (reaction: string) => {
    setLoading(true);
    try {
      const response = await api.post(
        reactionPath,
        { reaction }
      );
      onReactionsUpdate?.(response.data.allReactions);
      setShowPicker(false);
    } catch (error: any) {
      if (error.response?.status === 404) {
        toast.error(t('messages.messageNotFound'));
      } else if (error.response?.status === 429) {
        toast.error(t('messages.rateLimitedWait'));
      } else {
        toast.error(t('common.error'));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRemoveReaction = async (reaction: string) => {
    setLoading(true);
    try {
      const response = await api.delete(
        reactionPath,
        { data: { reaction } }
      );
      onReactionsUpdate?.(response.data.allReactions);
    } catch (error: any) {
      toast.error(error.response?.status === 429 ? t('messages.rateLimitedWait') : t('common.error'));
    } finally {
      setLoading(false);
    }
  };

  if (reactions.length === 0 && !showPicker) {
    return (
      <button
        onClick={() => setShowPicker(true)}
        className="msg-reactions-add"
        title={t('messages.addReaction')}
        disabled={loading} data-track-private
      >
        <SmilePlus size={16} />
      </button>
    );
  }

  return (
    <div className="msg-reactions" data-expanded={showPicker}>
      {/* Display existing reactions */}
      {reactions.map((r) => (
        <button
          type="button"
          key={r.reaction}
          className={`msg-reaction-chip${r.user_reacted ? ' is-mine' : ''}`}
          aria-pressed={Boolean(r.user_reacted)}
          disabled={loading}
          onClick={() =>
            r.user_reacted
              ? handleRemoveReaction(r.reaction)
              : handleAddReaction(r.reaction)
          }
          title={r.users?.map((u) => u.name).join(', ')} data-track-private
        >
          <span>{REACTION_EMOJI[r.reaction]}</span>
          <span>{r.count}</span>
          {r.user_reacted && (
            <X
              size={12}
              className="msg-reaction-chip-x"
            />
          )}
        </button>
      ))}

      {/* Add reaction button */}
      <div className="msg-reactions-picker-wrap" ref={pickerRef}>
        <button
          onClick={() => setShowPicker(!showPicker)}
          className="msg-reactions-add"
          title={t('messages.addReaction')}
          disabled={loading} data-track-private
        >
          <SmilePlus size={16} />
        </button>

        {/* Reaction picker */}
        {showPicker && (
          <div className="msg-reactions-picker" role="menu" aria-label={t('messages.addReaction')}>
            {REACTION_KEYS.map((reaction) => (
              <button
                key={reaction}
                onClick={() => handleAddReaction(reaction)}
                className="msg-reactions-picker-btn"
                title={t(`messages.reactions.${reaction}`)}
                disabled={loading} data-track-private
              >
                {REACTION_EMOJI[reaction]}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
