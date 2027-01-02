// Private business-owned Media management. Public feed remains unchanged.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import api from '../../api/axios';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../../api/authSessionEpoch';
import MediaPostCard from '../../pages/media/MediaPostCard';
import '../../pages/media/MediaStyles.css';
import '../../styles/BusinessMediaTab.css';

export default function BusinessMediaTab({ businessId, businessName }) {
  return <ScopedMedia key={JSON.stringify([businessId,currentAuthEpoch()])} businessId={businessId} businessName={businessName}/>;
}
function ScopedMedia({businessId,businessName}) {
  const {t}=useTranslation();
  const [data,setData]=useState(null),[loading,setLoading]=useState(true),[readError,setReadError]=useState(false);
  const [draft,setDraft]=useState(''),[pending,setPending]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[cursor,setCursor]=useState(null);
  const intent=useRef(null),busy=useRef(false),alive=useRef(true),generation=useRef(0),abort=useRef(null),epoch=useRef(currentAuthEpoch());
  const current=()=>alive.current&&isCurrentAuthEpoch(epoch.current);
  const load=useCallback(async(next=null)=>{
    abort.current?.abort();const controller=new AbortController();abort.current=controller;
    const seq=++generation.current;setLoading(true);setReadError(false);
    try {
      const {data:result}=await api.get(`/media/business/${businessId}/workspace-posts`,{signal:controller.signal,params:{limit:20,cursor:next||undefined},_authEpoch:epoch.current});
      if (!current()||seq!==generation.current||controller.signal.aborted) return;
      if (!Array.isArray(result?.posts)||typeof result.can_publish!=='boolean'||typeof result.has_more!=='boolean'||(result.has_more&&!result.next_cursor)) throw Error('Invalid response');
      setData(result);setCursor(next);
    } catch {if(current()&&seq===generation.current&&!controller.signal.aborted)setReadError(true);}
    finally{if(current()&&seq===generation.current&&!controller.signal.aborted)setLoading(false);}
  },[businessId]);
  useEffect(()=>{alive.current=true;load();return()=>{alive.current=false;abort.current?.abort();generation.current++;};},[load]);
  const publish=async()=>{
    if (busy.current||!data?.can_publish||!draft.trim()||!current())return;
    // Keep the exact request ID across an uncertain result. A changed draft
    // cannot accidentally reuse or silently discard that request.
    const previous=intent.current;
    if(previous&&previous.body!==draft.trim()){setError(t('businessMedia.retryOriginal'));return;}
    const request=previous||{body:draft.trim(),id:crypto.randomUUID()};
    intent.current=request;busy.current=true;setPending(true);setError('');setNotice('');
    try {
      const result=request.postId?{post:{id:request.postId}}:(await api.post('/media/posts',{body:request.body,business_id:businessId,client_request_id:request.id},{_authEpoch:epoch.current})).data;
      if(!current())return;
      const postId=result?.post?.id||result?.id;
      if(!postId)throw Error('Unconfirmed draft');
      // createPost always returns a private draft. The canonical publish
      // endpoint owns verification/safety and is safely replayable.
      request.postId=postId;
      const {data:publication}=await api.post(`/media/posts/${postId}/publish`,{}, {_authEpoch:epoch.current});
      if(!current())return;
      if(publication?.published!==true||String(publication?.post?.id)!==String(postId))throw Error('Unconfirmed publication');
      intent.current=null;setDraft(previous=>previous.trim()===request.body?'':previous);setNotice(t('businessMedia.posted'));await load(null);
    } catch(err) {
      if(!current())return;
      if(!request.postId&&err.response?.status>=400&&err.response.status<500&&err.response.status!==408&&err.response.status!==409&&err.response.status!==429)intent.current=null;
      setError(err.response?.data?.error||t('businessMedia.postFailed'));
    } finally{busy.current=false;if(current())setPending(false);}
  };
  return <section className="business-media-tab" aria-label={t('businessHub.tabMediaLabel')} data-private>
    <header><h2>{t('businessHub.tabMediaLabel')}</h2><Link to={"/media/compose?business="+encodeURIComponent(businessId)} data-track-private>{t('media.compose.title')}</Link></header>
    <div className="business-media-composer" aria-busy={pending}>
      <h3>{businessName||t('businessHub.tabMediaLabel')}</h3>
      {data&&!data.can_publish&&<p>{t('businessMedia.verificationRequired')}</p>}
      <label htmlFor="business-media-draft">{t('businessMedia.composePlaceholder')}</label>
      <textarea id="business-media-draft" value={draft} disabled={pending||!!intent.current} onChange={e=>setDraft(e.target.value)} rows={3}/>
      <button type="button" onClick={publish} disabled={pending||loading||readError||!data?.can_publish||!draft.trim()} data-track="ui.73f730e834.2">{pending?t('media.compose.posting'):intent.current?t('common.retry'):t('businessMedia.post')}</button>
      {error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}
    </div>
    <section aria-busy={loading}>
      {loading&&<p role="status">{t('common.loading')}</p>}
      {readError&&<div role="alert"><p>{t('profileMedia.loadFailed')}</p><button type="button" onClick={()=>load(cursor)} data-track="ui.73f730e834.1">{t('common.retry')}</button></div>}
      {!loading&&!readError&&data&&<>
        {data.posts.length===0?<p>{t('businessMedia.empty')}</p>:<div className="business-media-posts">{data.posts.map(item=>item.public_visible&&item.post?<MediaPostCard key={item.id} post={item.post} onUpdate={()=>load(cursor)}/>:<article key={item.id}>
          <p><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString()}</time></p>
          <p>{t('businessMedia.notPublic')} · {t(`businessMedia.status_${item.processing_status}`,{defaultValue:item.processing_status})}</p>
          {item.visibility==='unlisted'&&['draft','quarantine','failed','ready'].includes(item.processing_status)&&<Link to={"/media/compose?business="+encodeURIComponent(businessId)+"&draft="+encodeURIComponent(item.id)} data-track-private>{t('media.compose.title')}</Link>}
        </article>)}</div>}
        <nav aria-label={t('businessHub.tabMediaLabel')}><button type="button" onClick={()=>load(null)} disabled={!cursor} data-track-private>{t('businessMedia.newest')}</button><button type="button" onClick={()=>load(data.next_cursor)} disabled={!data.has_more} data-track-private>{t('helperEarningsV2.next')}</button></nav>
      </>}
    </section>
  </section>;
}
