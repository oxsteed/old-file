import { createMessageRequestId } from '../../../lib/messageRequestId';
import { Fragment, useEffect, useState, useRef, useLayoutEffect } from 'react';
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
export default function MessageThread(props) {
  return <ScopedMessageThread key={JSON.stringify([props.applicationId,props.side,props.ctx?.businessId])} {...props}/>;
}
function ScopedMessageThread({ applicationId, side = 'candidate', ctx = null }) {
  const { t, i18n } = useTranslation();
  const errorText = useCareerErrors();
  const { socket } = useSocket();
  const employer = side === 'employer';
  const thread = useLoad(() => (employer ? getTeamCareerMessages(applicationId,{markRead:document.visibilityState==='visible'}) : getMyCareerMessages(applicationId,{markRead:document.visibilityState==='visible'})), [applicationId, side]);
  const templates = useLoad(() => (employer && ctx ? listMessageTemplates(ctx) : Promise.resolve([])), [employer, ctx?.businessId, ctx?.employerType]);
  const [body, setBody] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [sending, setSending] = useState(false);
  const [reporting, setReporting] = useState(null);
  const [allMessages, setAllMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);

  const initialized=useRef(false);
  const sendingLock=useRef(false),pending=useRef(null),hiddenIds=useRef(new Set()),cached=useRef([]);
  cached.current=allMessages;
  const scrollRef=useRef(null),anchor=useRef(null);
  const order=(a,b)=>String(a.id).localeCompare(String(b.id),'en',{numeric:true});
  const merge=(prev,fresh)=>[...new Map([...prev,...fresh].map(m=>[String(m.id),hiddenIds.current.has(String(m.id))?{...m,hidden:true,body:null,contact_warning:false}:m])).values()].sort(order);
  const rememberAnchor=()=>{
    const scroll=scrollRef.current;
    if(!scroll)return;
    const first=[...scroll.querySelectorAll('[data-career-message-id]')].find(el=>el.getBoundingClientRect().bottom>=scroll.getBoundingClientRect().top);
    if(first)anchor.current={id:first.dataset.careerMessageId,top:first.getBoundingClientRect().top};
  };
  useLayoutEffect(()=>{
    const scroll=scrollRef.current,prior=anchor.current;
    if(scroll&&prior){
      const row=[...scroll.querySelectorAll('[data-career-message-id]')].find(el=>el.dataset.careerMessageId===prior.id);
      if(row)scroll.scrollTop+=row.getBoundingClientRect().top-prior.top;
    }
    anchor.current=null;
  },[allMessages]);
  useEffect(() => {
    if(!thread.data)return;
    const rows = thread.data.messages || [];
    rememberAnchor();
    setAllMessages(prev=>merge(prev,rows));
    if(!initialized.current){initialized.current=true;setHasMore(rows.length>=50);}
    else {
      const recent=new Set(rows.map(m=>String(m.id)));
      const older=cached.current.filter(m=>!recent.has(String(m.id))&&!m.hidden).map(m=>String(m.id));
      let cancelled=false;
      const load=employer?getTeamCareerMessages:getMyCareerMessages;
      (async()=>{
        for(let i=0;i<older.length&&!cancelled;i+=100){
          try{
            const result=await load(applicationId,{ids:older.slice(i,i+100).join(','),limit:100,markRead:false});
            if(cancelled)return;
            for(const msg of result.messages||[])if(msg.hidden)hiddenIds.current.add(String(msg.id));
            setAllMessages(prev=>merge(prev,result.messages||[]));
          }catch{/* thread's ordinary read/error remains visible; next refresh retries */}
        }
      })();
      return ()=>{cancelled=true;};
    }
  }, [thread.data]);

  useEffect(() => {
    if (!socket) return undefined;
    const onMessage = (evt) => {
      if(String(evt?.applicationId)!==String(applicationId))return;
      if(evt.hidden&&evt.messageId){
        hiddenIds.current.add(String(evt.messageId));
        setAllMessages(prev=>merge(prev,[]));
      }
      thread.reload();
    };
    const visible=()=>{if(document.visibilityState==='visible')thread.reload();};
    socket.on('careers:message', onMessage);
    document.addEventListener('visibilitychange',visible);
    return () => {socket.off('careers:message', onMessage);document.removeEventListener('visibilitychange',visible);};
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, applicationId]);

  const loadEarlier = async () => {
    const oldest = allMessages[0];
    if (!oldest?.id || olderLoading || !hasMore) return;
    setOlderLoading(true);
    try {
      const data = employer
        ? await getTeamCareerMessages(applicationId, { before: oldest.id, limit: 50,markRead:document.visibilityState==='visible' })
        : await getMyCareerMessages(applicationId, { before: oldest.id, limit: 50,markRead:document.visibilityState==='visible' });
      const older = data?.messages || [];
      rememberAnchor();
      setAllMessages(prev=>merge(prev,older));
      setHasMore(older.length >= 50);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setOlderLoading(false);
    }
  };

  const send = async (e) => {
    e.preventDefault();
    if (sendingLock.current||(!body.trim()&&!templateId))return;
    sendingLock.current=true;
    const sentBody=body.trim(),sentTemplate=templateId;
    const signature=JSON.stringify([sentBody,sentTemplate]);
    if(pending.current?.signature!==signature)pending.current={signature,id:createMessageRequestId()};
    const requestId=pending.current.id;
    setSending(true);
    try {
      const saved=employer?await sendTeamCareerMessage(applicationId,{body:sentBody||undefined,template_id:sentTemplate||undefined,client_request_id:requestId}):await sendMyCareerMessage(applicationId,sentBody,requestId);
      if(saved?.id)setAllMessages(prev=>merge(prev,[saved]));
      pending.current=null;
      setBody(current=>current.trim()===sentBody?'':current);
      setTemplateId(current=>current===sentTemplate?'':current);
      thread.reload();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      sendingLock.current=false;setSending(false);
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
      scrollRef={scrollRef}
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
      {thread.loading && !messages.length ? <Loading /> : null}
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
            <AuxiliaryThreadBubble messageId={m.id} mine={Boolean(m.mine)} time={m.created_at} locale={i18n.language} senderLabel={m.mine ? null : senderLabel}>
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