import { useSearchParams } from 'react-router-dom';
import '../styles/AccountExperience.css';
import '../styles/SupportCaseExperience.css';
import PageShell from '../components/PageShell';
import SupportConversationWorkspace from '../components/support/SupportConversationWorkspace';

export default function SupportAgentWorkspacePage() {
  const [searchParams] = useSearchParams();
  const businessId = searchParams.get('business');

  return (
    <PageShell>
      <main className="min-h-screen ox-support-agent-page">
        <div className="ox-account-container ox-support-body">
          <SupportConversationWorkspace businessId={businessId} embedded />
        </div>
      </main>
    </PageShell>
  );
}
