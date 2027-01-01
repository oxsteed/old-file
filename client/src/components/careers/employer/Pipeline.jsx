import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { bulkCareerStage, listCareerApplications } from '../../../api/careers';
import { STAGES, applicantLabel, factValueText, formatDate, groupByStage, rankingNotice } from '../../../features/careers/careersModel';
import { ActionButton, Empty, Loading, LoadError, Notice, StageChip, useLoad } from '../ui';
import ApplicationDetail from './ApplicationDetail';

const BULK = ['screening', 'interview', 'assessment'];

export default function Pipeline({ ctx, opening, locations, canApprove, onChanged, initialSelectedId = null }) {
  const { t, i18n } = useTranslation();
  const [sort, setSort] = useState('applied');
  const [stage, setStage] = useState('');
  const [selected, setSelected] = useState(initialSelectedId);
  const [picked, setPicked] = useState([]);
  const [bulkTo, setBulkTo] = useState('screening');
  const [view, setView] = useState('list');
  const [loadingMore, setLoadingMore] = useState(false);
  const pageScope = useRef(0);
  const pageBusy = useRef(false);
  useEffect(() => () => { pageScope.current++; }, []);
  const resetFilter = () => { pageScope.current++; pageBusy.current=false; setLoadingMore(false); setPicked([]); setSelected(null); };
  const list = useLoad(() => listCareerApplications(opening.id, { sort, stage: stage || undefined }), [opening.id, sort, stage]);
  const apps = list.data?.applications || [];
  const nextCursor = list.data?.next_cursor || null;
  // Dec 1 audit batch (B16, D-1146): the application list is keyset
  // paginated server-side; Load more appends the next page. Sort, stage
  // or opening changes reload from the first page via useLoad.
  const loadMore = async () => {
    if (!nextCursor || list.loading || pageBusy.current) return;
    const scope = pageScope.current;
    pageBusy.current = true; setLoadingMore(true);
    try {
      const page = await listCareerApplications(opening.id, { sort, stage: stage || undefined, cursor: nextCursor });
      if (scope !== pageScope.current) return;
      list.setData({ ...list.data, applications: [...apps, ...(page.applications || [])], next_cursor: page.next_cursor || null });
    } finally {
      if (scope === pageScope.current) { pageBusy.current = false; setLoadingMore(false); }
    }
  };
  const notice = rankingNotice(list.data?.ranking);
  const counts = groupByStage(apps);

  const renderCard = (a) => (
    <div className={`ox-careers-app ox-careers-list-item${selected === a.id ? ' selected' : ''}`}>
      <div className="ox-careers-row">
        {ctx.employerType !== 'platform' ? (
          <input
            type="checkbox"
            aria-label={t('careers.employer.select', { name: applicantLabel(a, t) })}
            checked={picked.includes(a.id)}
            onChange={(e) => setPicked((p) => (e.target.checked ? [...p, a.id] : p.filter((x) => x !== a.id)))} data-track="ui.57d21505cf.1"
          />
        ) : null}
        <button type="button" className="ox-careers-btn" onClick={() => setSelected(a.id)} data-track="ui.57d21505cf.2">{applicantLabel(a, t)}</button>
        <StageChip stage={a.stage} />
      </div>
      <p>{formatDate(a.created_at, i18n.language)}{a.is_guest ? ` · ${t('careers.employer.verified.guest_not_verified')}` : ''}</p>
      {a.shared_facts?.length ? (
        <div className="ox-careers-facts">
          {a.shared_facts.slice(0, 4).map((f, i) => <span key={`${f.fact_type}-${i}`} className="ox-careers-chip">{t(`careers.facts.${f.fact_type}`)} {factValueText(f, i18n.language)}</span>)}
        </div>
      ) : null}
      {a.ai_reasons?.length ? (
        <p className="ox-careers-subtle">
          {t('careers.ranking.why')}{' '}
          {a.ai_reasons.map((r) => `${t(`careers.employer.checklist.${r.kind}`, { code: r.code || '' })}: ${r.status === 'met' ? t('careers.employer.met') : t('careers.employer.notShown')}`).join(' · ')}
        </p>
      ) : null}
    </div>
  );

  return (
    <div className="ox-careers-split">
      <div>
        <div className="ox-careers-filters">
          <select aria-label={t('careers.employer.sort')} value={sort} onChange={(e) => {resetFilter();setSort(e.target.value);}}>
            <option value="applied">{t('careers.employer.sortApplied')}</option>
            <option value="ai">{t('careers.employer.sortAi')}</option>
          </select>
          <select aria-label={t('careers.employer.stageFilter')} value={stage} onChange={(e) => {resetFilter();setStage(e.target.value);}}>
            <option value="">{t('careers.employer.allStages')}</option>
            {STAGES.map((s) => <option key={s} value={s}>{t(`careers.stage.${s}`)}{opening.stage_counts?.[s] != null && !stage ? ` (${opening.stage_counts[s]})` : ''}</option>)}
          </select>
          <div className="ox-careers-row" role="group" aria-label={t('careers.employer.viewLabel')}>
            <button type="button" className={`ox-careers-btn${view === 'list' ? ' primary' : ''}`} aria-pressed={view === 'list'} onClick={() => setView('list')} data-track="ui.57d21505cf.3">{t('careers.employer.viewList')}</button>
            <button type="button" className={`ox-careers-btn${view === 'board' ? ' primary' : ''}`} aria-pressed={view === 'board'} onClick={() => setView('board')} data-track="ui.57d21505cf.4">{t('careers.employer.viewBoard')}</button>
          </div>
        </div>
        {sort === 'ai' && notice ? <Notice>{t(`careers.ranking.neutral.${notice}`)}</Notice> : null}
        {sort === 'ai' && !notice ? <p className="ox-careers-subtle">{t('careers.ranking.aiOn')}</p> : null}
        {list.loading && !list.data ? <Loading /> : null}
        <LoadError error={list.error} onRetry={list.reload} />
        {list.data && !apps.length ? <Empty>{t('careers.employer.noApplicants')}</Empty> : null}
        {ctx.employerType !== 'platform' && picked.length ? (
          <div className="ox-careers-row ox-careers-app">
            <span>{t('careers.employer.selected', { count: picked.length })}</span>
            <select aria-label={t('careers.employer.bulkMove')} value={bulkTo} onChange={(e) => setBulkTo(e.target.value)}>
              {BULK.map((s) => <option key={s} value={s}>{t(`careers.stage.${s}`)}</option>)}
            </select>
            <ActionButton
              onClick={async () => {
                const scope=pageScope.current;
                const r = await bulkCareerStage(ctx.businessId, picked.filter(id=>apps.some(a=>a.id===id)), bulkTo);
                if(scope!==pageScope.current)return;
                if (r.checkout_url) { window.location.assign(r.checkout_url); return; }
                toast.success(t('careers.employer.bulkMoved', { count: (r.moved || []).length }));
                setPicked([]);
                resetFilter();list.reload();
              }}
            >
              {t('careers.employer.bulkMove')}
            </ActionButton>
          </div>
        ) : null}
        {view === 'board' ? (
          <div className="ox-careers-board" aria-label={t('careers.employer.viewBoard')}>
            {STAGES.filter((s) => !stage || s === stage).map((s) => (
              <section key={s} className="ox-careers-board-col" aria-labelledby={`stage-col-${s}`}>
                <h4 id={`stage-col-${s}`}>{t(`careers.stage.${s}`)} <span className="ox-careers-subtle">({counts[s]?.length || 0}{nextCursor ? '+' : ''})</span></h4>
                <ul className="ox-careers-list">
                  {(counts[s] || []).map((a) => <li key={a.id}>{renderCard(a)}</li>)}
                </ul>
              </section>
            ))}
          </div>
        ) : null}
        <ul className="ox-careers-list" hidden={view === 'board'}>
          {(view === 'board' ? [] : apps).map((a) => (
            <li key={a.id}>
              {renderCard(a)}
            </li>
          ))}
        </ul>
        {nextCursor ? (
          <div className="ox-careers-row">
            <ActionButton onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? t('common.loading') : t('careers.loadMore')}
            </ActionButton>
          </div>
        ) : null}
      </div>
      <div>
        {selected ? (
          <ApplicationDetail
            key={selected}
            applicationId={selected}
            opening={opening}
            locations={locations}
            canApprove={canApprove}
            onChanged={() => { pageScope.current++;pageBusy.current=false;setLoadingMore(false);setPicked([]);list.reload();onChanged?.(); }}
          />
        ) : <Empty>{t('careers.employer.pickApplicant')}</Empty>}
      </div>
    </div>
  );
}
