import {useState,useCallback} from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import PageMeta from '../components/PageMeta';
import PageShell from '../components/PageShell';
import SectionLoadError from '../components/SectionLoadError';
import {useAuth} from '../hooks/useAuth';
import api from '../api/axios';
import {accountScope,useCreditRead,currencyCode,formatMajorExact,hundredthsToMajor} from '../lib/creditCustomerRead';
import '../styles/CreditCustomerExperience.css';
import '../styles/CreditRecordsExperience.css';

export default function TaxReportsPage(){
 const {user}=useAuth();return <TaxReport key={accountScope(user)} scope={accountScope(user)} signedIn={!!user}/>;
}
function TaxReport({scope,signedIn}){
 const {t,i18n}=useTranslation();
 const [year,setYear]=useState(new Date().getUTCFullYear()-1);
 const locale=i18n.resolvedLanguage||i18n.language||'en';
 const query=useCallback(async()=>{
   const {data}=await api.get('/tax/summary',{params:{year}});
   if(!data||Number(data.year)!==year)throw Error('Tax report year mismatch');
   return data;
 },[year]);
 const read=useCreditRead(JSON.stringify([scope,year]),query,signedIn);
 const value=read.data;
 const cardsFor=value=>value?[
  [t('taxReports.helperEarnings'),value.helper_earnings?.gross_cents],
  [t('taxReports.businessRevenue'),value.business_revenue?.revenue_cents],
  [t('taxReports.expenses'),value.total_expense_cents],
  [t('taxReports.netIncome'),value.net_income_cents],
 ]:[];
 return <PageShell><PageMeta title={t('taxReports.title')} description={t('taxReports.description')} noIndex/>
  <main className="credit-customer-experience credit-records-page" dir={i18n.dir()}>
   <header className="credit-records-header"><div><Link className="credit-experience-secondary" to="/statements">{t('taxReports.backToStatements')}</Link><h1 className="credit-experience-heading">{t('taxReports.title')}</h1><p className="credit-experience-muted">{t('taxReports.description')}</p></div><label className="credit-experience-label">{t('taxReports.year')}<select className="credit-experience-select" value={year} onChange={e=>setYear(Number(e.target.value))}>{[0,1,2,3].map(offset=><option key={offset} value={new Date().getUTCFullYear()-offset-1}>{new Date().getUTCFullYear()-offset-1}</option>)}</select></label></header>
   {read.status==='loading'&&<div className="credit-experience-loading" role="status">{t('taxReports.loading')}</div>}
   {['error','not_found'].includes(read.status)&&<SectionLoadError onRetry={read.refresh}/>}
   {read.status==='ready'&&value&&<>
    {(Array.isArray(value.currencies)&&value.currencies.length?value.currencies:[value]).map((ledger,index)=>{
      const code=currencyCode(ledger.currency_code??ledger.currency);
      const money=amount=>formatMajorExact(hundredthsToMajor(amount),code,locale);
      return <section key={code??index} className="credit-experience-card credit-records-stack" aria-label={t('taxReports.summary')}><div className="credit-records-section-head"><h2 className="credit-experience-section-title">{t('taxReports.summary')} · {value.year}</h2>{code&&<strong>{code}</strong>}</div>
      {!code&&<p className="credit-experience-muted">{t('creditRecords.taxCurrencyUnknown')}</p>}
      <div className="credit-records-metrics">{cardsFor(ledger).map(([label,amount])=><article key={label} className="credit-experience-card credit-records-metric"><span className="credit-experience-muted">{label}</span><strong>{money(amount)}</strong></article>)}</div>
      {ledger.expense_by_category?.length>0&&<div><h2>{t('creditRecords.expenseBreakdown')}</h2>{ledger.expense_by_category.map((row,i)=><div className="credit-records-section-head" key={row.category??i}><span>{row.category??'—'}</span><strong>{money(row.total_cents)}</strong></div>)}</div>}</section>;
    })}
    <section className="credit-experience-card credit-records-stack"><h2 className="credit-experience-section-title">{t('creditRecords.reportNotice')}</h2><p>{t('creditRecords.reportedFormFlag')}: {value.form_1099_required===true?t('common.yes'):value.form_1099_required===false?t('common.no'):'—'}</p><p className="credit-experience-muted">{value.disclaimer||t('taxReports.disclaimer')}</p></section>
   </>}
  </main>
 </PageShell>;
}
