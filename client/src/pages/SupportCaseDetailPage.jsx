import { Link, useLocation, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import { useAuth } from '../hooks/useAuth';
import { currentAuthEpoch } from '../api/authSessionEpoch';
import SupportCasePageBody from '../components/support/SupportCasePageBody';
import '../styles/AccountExperience.css';
import '../styles/SupportCaseExperience.css';

export default function SupportCaseDetailPage() {
  const {t}=useTranslation();
  const {caseId}=useParams();
  const path=useLocation().state?.returnTo;
  const returnPath=typeof path==='string' && (/^\/statements\/[a-zA-Z0-9_%.-]+\/entries\/[a-zA-Z0-9_%.-]+$/.test(path)||/^\/delivery\/jobs\/[1-9]\d*$/.test(path))?path:null;
  const {user}=useAuth();
  const scope=JSON.stringify([user?.id??null,currentAuthEpoch(),caseId]);
  return <div className="min-h-screen bg-surf-slate-950 text-fg-white">
    <PageMeta title={t('support.hub.myCases')} noIndex/>
    <Navbar/>
    {returnPath&&<Link to={returnPath}>{t('common.back')}</Link>}
    {user?.id&&<SupportCasePageBody key={scope} scope={scope} caseId={caseId}/>}
    <Footer/>
  </div>;
}
