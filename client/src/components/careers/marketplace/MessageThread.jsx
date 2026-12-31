import { Fragment, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { useTranslation } from 'react-i18next';
import {
  getMyCareerMessages, getTeamCareerMessages, listMessageTemplates, reportMyCareerMessage, reportTeamCareerMessage,
  sendMyCareerMessage, sendTeamCareerMessage,
} from '../../../api/careers';
import { Empty, LoadError, Loading, Notice, useCareerErrors, useLoad } from '../ui';
import { useSocket } from '../../../hooks/useSocket';
import { MESSAGE_REPORT_REASONS } from '../../../features/careers/marketplaceModel';
import { ReportForm } from './shared';
import {
  AuxiliaryThreadPanel,
  AuxiliaryThreadBubble,
  AuxiliaryThreadComposer,
  AuxiliaryThreadDaySeparator,
} from '../../messaging/AuxiliaryMessengerThread';
import { dayKeyOf, describeDay } from '../../messaging/msgThreadHelpers';
import '../../messaging/SharedMessengerShell.css';

/**
 * One application's conversation. side="candidate" (the worker) or
 * "employer" (the hiring team, optionally with saved templates). New
 * messages arrive over the /chat socket as ids only and are re-read here.
 */
export default function MessageThread({ applicationId, side = 'candidate', ctx = null }) {
  const { t, i18n } = useTranslation();
  const errorText = useCareerErrors();
  const { socket } = useSocket();
  const employer = side === 'employer';
  const thread = useLoad(() => (employer ? getTeamCareerMessages(applicationId) : getMyCareerMessages(applicationId)), [applicationId, side]);
  const templates = useLoad(() => (employer && ctx ? listMessageTemplates(ctx) : Promise.resolve([])), [employer, ctx?.businessId, ctx?.employerType]);
  const [body, setBody] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [sending, setSending] = useState(false);
  const [reporting, setReporting] = useState(null);
  const [allMessages, setAllMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);

  useEffect(() => {
    const rows = thread.data?.messages || [];
    setAllMessages(rows);
    setHasMore(rows.length >= 50);
  }, [thread.data]);

  useEffect(() => {
    if (!socket) return undefined;
    const onMessage = (evt) => { if (Number(evt?.applicationId) === Number(applicationId)) thread.reload(); };
    socket.on('careers:message', onMessage);
    return () => socket.off('careers:message', onMessage);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, applicationId]);

  const loadEarlier = async () => {
    const oldest = allMessages[0];
    if (!oldest?.id || olderLoading || !hasMore) return;
    setOlderLoading(true);
    try {
      const data = employer
        ? await getTeamCareerMessages(applicationId, { before: oldest.id, limit: 50 })
        : await getMyCareerMessages(applicationId, { before: oldest.id, limit: 50 });
      const older = data?.messages || [];
      setAllMessages((prev) => {
        const ids = new Set(prev.map((m) => m.id));
        const prepend = older.filter((m) => !ids.has(m.id));
        return prepend.length ? [...prepend, ...prev] : prev;
      });
      setHasMore(older.length >= 50);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setOlderLoading(false);
    }
  };

  const send = async (e) => {
    e.preventDefault();
    if (!body.trim() && !templateId) return;
    setSending(true);
    try {
      if (employer) await sendTeamCareerMessage(applicationId, { body: body.trim() || undefined, template_id: templateId || undefined });
      else await sendMyCareerMessage(applicationId, body.trim());
      setBody(''); setTemplateId('');
      thread.reload();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSending(false);
    }
  };

  const messages = allMessages;
  const dayLabel = (createdAt) => {
    const block = describeDay(createdAt, new Date());
    const shortDate = block.date.toLocaleDateString(i18n.language, { month: 'short', day: 'numeric' });
    if (block.isToday) return `${t('msgThread.today')}, ${shortDate}`;
    if (block.isYesterday) return `${t('msgThread.yesterday')}, ${shortDate}`;
    return block.date.toLocaleDateString(i18n.language, {
      weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
    });
  };
  let lastDayKey = '';
  const titleId = `careers-thread-title-${applicationId}`;
  return (
    <AuxiliaryThreadPanel
      className="ox-careers-section ox-careers-panel"
      titleId={titleId}
      title={t('careers.mk.messages.thread')}
      subtitle={employer ? t('careers.mk.messages.teamHint') : t('careers.mk.messages.candidateHint')}
      loadEarlier={hasMore ? () => { void loadEarlier(); } : null}
      loadEarlierLabel={olderLoading ? t('messages.loadingMessages') : t('careers.mk.messages.loadEarlier')}
      loadingEarlier={olderLoading}
      footer={(
        <>
          {employer ? <LoadError error={templates.error} onRetry={templates.reload} /> : null}
          {employer && (templates.data || []).length ? (
            <label className="ox-careers-field" htmlFor={`tpl-${applicationId}`}>
              <span>{t('careers.mk.templates.use')}</span>
              <select id={`tpl-${applicationId}`} value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                <option value="">{t('careers.mk.templates.none')}</option>
                {templates.data.map((tpl) => <option key={tpl.id} value={tpl.id}>{tpl.name}</option>)}
              </select>
            </label>
          ) : null}
          <AuxiliaryThreadComposer
            inputId={`msg-body-${applicationId}`}
            multiline
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onSubmit={send}
            sending={sending}
            canSubmit={() => Boolean(body.trim() || templateId)}
            placeholder={t('careers.mk.messages.write')}
            sendLabel={t('careers.mk.messages.send')}
            maxLength={4000}
          />
          <p className="ox-careers-subtle">{t('careers.mk.messages.safety')}</p>
        </>
      )}
    >
      {thread.loading && !thread.data ? <Loading /> : null}
      <LoadError error={thread.error} onRetry={thread.reload} />
      {!thread.loading && !messages.length && !thread.error ? <Empty>{t('careers.mk.messages.empty')}</Empty> : null}
      {messages.map((m) => {
        const dk = dayKeyOf(m.created_at);
        const showDay = dk && dk !== lastDayKey;
        if (showDay) lastDayKey = dk;
        const senderLabel = m.mine
          ? t('careers.mk.messages.you')
          : (m.side === 'employer' ? m.sender_label : t('careers.mk.messages.applicant'));
        return (
          <Fragment key={m.id}>
            {showDay ? <AuxiliaryThreadDaySeparator label={dayLabel(m.created_at)} /> : null}
            <AuxiliaryThreadBubble mine={Boolean(m.mine)} time={m.created_at} locale={i18n.language} senderLabel={m.mine ? null : senderLabel}>
              {m.hidden ? <p className="ox-careers-subtle">{t('careers.mk.messages.hidden')}</p> : <p>{m.body}</p>}
              {m.contact_warning ? <Notice tone="warn">{t('careers.mk.messages.contactWarning')}</Notice> : null}
              {!m.mine && !m.hidden ? (
                <button type="button" className="ox-careers-link" onClick={() => setReporting(m.id)} data-track-private>
                  {t('careers.mk.actions.report')}
                </button>
              ) : null}
              {reporting === m.id ? (
                <ReportForm
                  idPrefix={`msg-${m.id}`}
                  reasons={MESSAGE_REPORT_REASONS}
                  reasonKey="careers.mk.report.messageReasons"
                  onCancel={() => setReporting(null)}
                  onSubmit={async ({ reason }) => {
                    if (employer) await reportTeamCareerMessage(applicationId, m.id, reason);
                    else await reportMyCareerMessage(applicationId, m.id, reason);
                    setReporting(null);
                  }}
                />
              ) : null}
            </AuxiliaryThreadBubble>
          </Fragment>
        );
      })}
    </AuxiliaryThreadPanel>
  );
}