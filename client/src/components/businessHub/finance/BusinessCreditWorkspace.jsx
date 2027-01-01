import { useState, useCallback,useMemo } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import OxsteedCreditTopupPanel from '../../credit/OxsteedCreditTopupPanel';
import { getBusinessCreditRevenue, listBusinessCreditTopupPage } from '../../../api/businesses';
import useWorkspaceResource from '../../../hooks/useWorkspaceResource';
import { validFinancialRows, hubMinor, fmtDate } from './financePresentation';

// G-22: business-funded Credit tab content. The owner/manager names a
// member, records why the business is funding them, and pays with their own
// card; the member is credited once the payment clears. History below shows
// every funded top-up with its reason (the audit record).
function BusinessCreditFundingTab({ businessId, members, currency, canFund, scopeKey }) {
  const { t } = useTranslation();
  const { t: ct } = useTranslation('credit');
  const [historyOffset, setHistoryOffset] = useState(0);
  const [selected,setSelected]=useState(null);
  const funding=useMemo(()=>({businessId,members}),[businessId,members]);
  const read = useCallback(() => listBusinessCreditTopupPage(businessId, { offset: historyOffset }), [businessId, historyOffset]);
  const resource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey, businessId, historyOffset]), enabled: true, read });
  const history = resource.data?.topups || [];
  const historyPage = resource.data?.pagination || null;
  const historyLoading = resource.status === 'loading';
  const historyError = resource.status !== 'ready' && !historyLoading;
  const loadHistory = resource.reload;
  const memberName = (topup) => {
    const m = (members || []).find((row) => String(row.user_id) === String(topup.recipientCustomerId));
    return m ? [m.first_name, m.last_name].filter(Boolean).join(' ') || m.member_email : topup.recipientCustomerId;
  };
  return (
    <div>
      {(canFund||selected)&&<section className="bh-card">{selected&&<button className="bh-btn" type="button" onClick={()=>setSelected(null)} data-track-private>{t('common.close')}</button>}<OxsteedCreditTopupPanel key={selected||'new'}
        currency={currency} businessFunding={funding} initialTopupId={selected} disabled={!canFund} readOnlyRecord={!canFund}
        onCredited={loadHistory}/></section>}
      <section className="bh-card" aria-labelledby="bh-credit-history">
        <h2 id="bh-credit-history">{t('businessHub.creditHistoryTitle')}</h2>
        {historyLoading ? <p className="bh-loading" role="status">{t('businessHub.loading')}</p> : historyError ? (
          <div role="alert">
            <p>{t('businessHub.creditHistoryLoadFailed')}</p>
            <button type="button" className="bh-btn" onClick={loadHistory} data-track="ui.83b215c0c9.119" data-track-private>{t('businessHub.creditRevenueRetry')}</button>
          </div>
        ) : history.length === 0 ? (
          <p>{t('businessHub.creditHistoryEmpty')}</p>
        ) : (
          <div className="bh-table-wrap" role="region" tabIndex={0} aria-label={t('businessHub.creditHistoryTitle')}><table className="bh-table">
            <thead><tr><th>{t('businessHub.creditHistoryMember')}</th><th>{t('businessHub.creditHistoryAmount')}</th><th>{t('businessHub.creditHistoryStatus')}</th><th>{t('businessHub.creditHistoryApproval')}</th><th>{t('businessHub.creditHistoryReason')}</th><th>{t('businessHub.colDue')}</th><th>{t('businessHub.colActions')}</th></tr></thead>
            <tbody>
              {history.map((row) => (
                <tr key={row.id}>
                  <td>{memberName(row)}</td>
                  <td>{hubMinor(row.amountCents, row.currencyCode, t, row.currencyMinorUnits)}</td>
                  <td>{ct(`walletTopup.status.${row.status}`, { defaultValue: row.status })}</td>
                  <td>{row.fundingState ? ct(`walletTopup.fundingState_${row.fundingState}`, { defaultValue: row.fundingState }) : '-'}</td>
                  <td>{row.fundingReason || '-'}</td><td>{fmtDate(row.createdAt)}</td><td><button className="bh-btn" type="button" onClick={()=>setSelected(row.id)} data-track-private>{t('common.view')}</button></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
        {!historyLoading && !historyError && historyPage?.offset > 0 && <button type="button" className="bh-btn" onClick={() => setHistoryOffset(Math.max(0, historyOffset - historyPage.limit))} data-track-private>{t('reviewW11Learn.previousPage')}</button>}
        {!historyLoading && !historyError && historyPage?.hasMore && <button type="button" className="bh-btn" onClick={() => setHistoryOffset(historyPage.nextOffset)} data-track-private>{t('reviewW11Learn.nextPage')}</button>}
      </section>
    </div>
  );
}

// Slice C item 15 (BO-15): the business owner's Credit revenue view —
// Credit received, settlements, payouts and participant status for this
// business, from GET /businesses/:id/credit-revenue. A failed load shows
// an error with a retry, never an empty state. Settlement and payout
// statuses use the credit namespace's localized status keys; participant
// types use the localized admin participant-type keys.
const CREDIT_REVENUE_SETTLEMENT_STATUS_KEY = {
  pending: 'statusPending',
  approved: 'statusApproved',
  paid: 'statusPaid',
  reversed: 'statusReversed',
  disputed: 'statusDisputed',
  voided: 'statusVoided',
};
const CREDIT_REVENUE_PAYOUT_STATUS_KEY = {
  none: 'statusNone',
  initiated: 'statusInitiated',
  paid: 'statusPaid',
  failed: 'statusFailed',
};
const CREDIT_REVENUE_PARTICIPANT_TYPE_KEY = {
  restaurant: 'adminParticipantTypeRestaurant',
  business: 'adminParticipantTypeBusiness',
  helper: 'adminParticipantTypeHelper',
  subscription_merchant: 'adminParticipantTypeSubscriptionMerchant',
  qr_merchant: 'adminParticipantTypeQrMerchant',
  delivery_merchant: 'adminParticipantTypeDeliveryMerchant',
  consulting_seller: 'adminParticipantTypeConsultingSeller',
  invoice_seller: 'adminParticipantTypeInvoiceSeller',
  product_seller: 'adminParticipantTypeProductSeller',
  rental_seller: 'adminParticipantTypeRentalSeller',
  logistics: 'adminParticipantTypeLogistics',
};
const CREDIT_REVENUE_PARTICIPANT_STATUS_KEY = {
  pending: 'creditApplyStatusPending',
  active: 'creditApplyStatusActive',
  suspended: 'creditApplyStatusSuspended',
  revoked: 'creditApplyStatusRevoked',
};

function BusinessCreditRevenueSection({ businessId, scopeKey }) {
  const { t } = useTranslation();
  const { t: ct } = useTranslation('credit');
  const [offset, setOffset] = useState(0);
  const read = useCallback(async () => {
    const data = await getBusinessCreditRevenue(businessId, { offset });
    if (String(data?.businessId) !== String(businessId) || !validFinancialRows(data.participants) || !validFinancialRows(data.settlements) || !validFinancialRows(data.totalsByCurrency) || !data.pagination || data.totalsScope !== 'all_business_settlements') throw new Error('Invalid Credit revenue response');
    return data;
  }, [businessId, offset]);
  const resource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey, businessId, offset]), enabled: true, read });
  const revenue = resource.data;
  const loading = resource.status === 'loading';
  const error = resource.status !== 'ready' && !loading;
  const load = resource.reload;
  return (
    <section className="bh-card" aria-labelledby="bh-credit-revenue">
      <h2 id="bh-credit-revenue">{t('businessHub.creditRevenueTitle')}</h2>
      <p>{t('businessHub.creditRevenueIntro')}</p>
      {loading ? <p className="bh-loading" role="status">{t('businessHub.loading')}</p> : error ? (
        <div role="alert">
          <p>{t('businessHub.creditRevenueLoadFailed')}</p>
          <button type="button" className="bh-btn" onClick={load} data-track="ui.83b215c0c9.120" data-track-private>{t('businessHub.creditRevenueRetry')}</button>
        </div>
      ) : !revenue?.participants?.length && !revenue.totalsByCurrency.length && !revenue.settlements.length ? (
        <div>
          <p>{t('businessHub.creditRevenueApplyLead')}</p>
          <Link to="/credit/apply" className="bh-btn primary">{t('businessHub.creditRevenueApplyLink')}</Link>
        </div>
      ) : (
        <div>
          <ul>
            {revenue.participants.map((participant) => (
              <li key={participant.participantId}>
                {ct(CREDIT_REVENUE_PARTICIPANT_TYPE_KEY[participant.participantType] || 'adminParticipantTypeBusiness')}
                {' · '}
                {ct(CREDIT_REVENUE_PARTICIPANT_STATUS_KEY[participant.status] || 'creditApplyStatusPending')}
                {(participant.partnerStatus === 'suspended' || participant.partnerStatus === 'terminated') && (
                  <>
                    {' · '}
                    {ct(participant.partnerStatus === 'suspended' ? 'creditApplyPartnerSuspended' : 'creditApplyPartnerTerminated')}
                  </>
                )}
              </li>
            ))}
          </ul>
          <p>
            <Link to="/credit/apply">{t('businessHub.creditRevenueViewApplication')}</Link>
          </p>
          {revenue.totalsByCurrency.map((total) => (
            <div key={total.currencyCode ?? 'unknown'}>
              <h3>{total.currencyCode || t('businessHub.financialAmountUnavailable')}</h3>
              <dl>
                <div><dt>{t('businessHub.creditRevenueReceived')}</dt><dd>{hubMinor(total.receivedGrossCents, total.currencyCode, t, total.currencyMinorUnits)}</dd></div>
                <div><dt>{t('businessHub.creditRevenuePending')}</dt><dd>{hubMinor(total.pendingNetCents, total.currencyCode, t, total.currencyMinorUnits)}</dd></div>
                <div><dt>{t('businessHub.creditRevenuePaid')}</dt><dd>{hubMinor(total.paidNetCents, total.currencyCode, t, total.currencyMinorUnits)}</dd></div>
                <div><dt>{t('businessHub.creditRevenueReversed')}</dt><dd>{hubMinor(total.reversedNetCents, total.currencyCode, t, total.currencyMinorUnits)}</dd></div>
              </dl>
            </div>
          ))}
          <h3>{t('businessHub.creditRevenueSettlements')}</h3>
          {revenue.settlements?.length === 0 ? (
            <p>{t('businessHub.creditRevenueNoSettlements')}</p>
          ) : (
            <div className="bh-table-wrap" role="region" tabIndex={0} aria-label={t('businessHub.creditRevenueSettlements')}><table className="bh-table">
              <thead><tr><th>{t('businessHub.creditRevenuePeriod')}</th><th>{t('businessHub.creditHistoryAmount')}</th><th>{t('businessHub.creditRevenueNet')}</th><th>{t('businessHub.creditHistoryStatus')}</th><th>{t('businessHub.creditRevenuePayout')}</th><th>{t('businessHub.creditRevenuePaidAt')}</th></tr></thead>
              <tbody>
                {revenue.settlements.map((settlement) => (
                  <tr key={settlement.id}>
                    <td>{fmtDate(settlement.periodStart)} – {fmtDate(settlement.periodEnd)}</td>
                    <td>{hubMinor(settlement.grossCents, settlement.currencyCode, t, settlement.currencyMinorUnits)}</td>
                    <td>{hubMinor(settlement.netCents, settlement.currencyCode, t, settlement.currencyMinorUnits)}</td>
                    <td>{ct(CREDIT_REVENUE_SETTLEMENT_STATUS_KEY[settlement.status] || 'statusPending')}</td>
                    <td>{ct(CREDIT_REVENUE_PAYOUT_STATUS_KEY[settlement.payoutStatus || 'none'] || 'statusNone')}</td>
                    <td>{settlement.paidAt ? fmtDate(settlement.paidAt) : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          {revenue.pagination?.offset > 0 && <button type="button" className="bh-btn" onClick={() => setOffset(Math.max(0, offset - revenue.pagination.limit))} data-track-private>{t('reviewW11Learn.previousPage')}</button>}
          {revenue.pagination?.hasMore && <button type="button" className="bh-btn" onClick={() => setOffset(revenue.pagination.nextOffset)} data-track-private>{t('reviewW11Learn.nextPage')}</button>}
        </div>
      )}
    </section>
  );
}


export default function BusinessCreditWorkspace({ businessId, members, currency, scopeKey, canReadRevenue, canReadFunding, canFund }) {
  return <>
    {canReadRevenue && <BusinessCreditRevenueSection key={scopeKey||businessId} businessId={businessId} scopeKey={scopeKey} />}
    {canReadFunding && <BusinessCreditFundingTab key={scopeKey||businessId} businessId={businessId} members={members} currency={currency} scopeKey={scopeKey} canFund={canFund} />}
  </>;
}
