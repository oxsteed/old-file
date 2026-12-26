import { useParams,useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import PageMeta from '../components/PageMeta';
import { currentAuthEpoch } from '../api/authSessionEpoch';
import SupportCasePageBody from '../components/support/SupportCasePageBody';
import '../styles/AccountExperience.css';
import '../styles/SupportCaseExperience.css';

export default function SupportGuestCasePage() {
  const {t}=useTranslation();
  const {caseId}=useParams();
  const [searchParams]=useSearchParams();
  const token=searchParams.get('t')||'';
  const scope=JSON.stringify([caseId,token,currentAuthEpoch()]);
  return <div className="min-h-screen bg-surf-slate-950 text-fg-white">
    <PageMeta title={t('support.hub.myCases')} noIndex/>
    <Navbar/>
    <SupportCasePageBody key={scope} scope={scope} caseId={caseId} token={token} guest/>
    <Footer/>
  </div>;
}
