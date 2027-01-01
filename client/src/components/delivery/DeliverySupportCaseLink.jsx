import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { supportCasePath } from '../../shared/supportDestinations';

const statusKey = Object.freeze({
  open:'statusOpen', assigned:'statusAssigned', in_progress:'statusInProgress',
  waiting_for_customer:'statusWaitingReply', waiting_for_agent:'statusWaitingAgent',
  pending:'statusPending', escalated:'statusEscalated', reopened:'statusReopened',
  resolved:'statusResolved', closed:'statusClosed', merged:'statusMerged',
});

// Support status is independent of the delivery/issue/dispute status.
export default function DeliverySupportCaseLink({ supportCase, jobId }) {
  const { t } = useTranslation();
  if (!supportCase || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(supportCase.id))
      || !/^[1-9]\d*$/.test(String(jobId))) return null;
  return <span data-track-private>
    {' · '}<Link to={supportCasePath(supportCase.id)} state={{returnTo:`/delivery/jobs/${jobId}`}}>{t('support.hub.viewCase')} ({t('support.hub.caseNumber',{number:supportCase.caseNumber})})</Link>
    {' · '}{t(`support.hub.${statusKey[supportCase.status] || 'statusUnknown'}`)}
  </span>;
}
