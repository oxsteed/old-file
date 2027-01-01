import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import {
  getCreditFundingPath,createCreditFundingQuote,formatFoodMoney,
  submitCreditFundingProof,
} from '../../api/food';
import { apiErrorMessage } from './foodShared';
import {parseCreditMajorAmount} from '../../lib/creditCurrency';
import {reservePricingText} from './restaurantReservePricingText';

/**
 * Approval funding step: the restaurant funds its OxSteed Credit reserve.
 *
 * Two paths (determined server-side by Stripe availability for the
 * restaurant's country):
 *  - stripe: "Fund your reserve" button -> Stripe checkout (Phase 4 flow).
 *  - manual: OxSteed's payment instructions + proof upload form.
 *
 * Approval isn't complete until funding_status = 'funded': the banner
 * stays until then.
 */
export default function RestaurantCreditFundingPanel({ restaurant, approval, onFunded }) {
  const { t,i18n } = useTranslation('credit');
  const text=reservePricingText(i18n.language);
  const [fundingPath, setFundingPath] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const { t: commonT } = useTranslation('common');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [proof, setProof] = useState(null);
  const requestRef=useRef(null);
  const proofInputRef=useRef(null);
  const [submitting, setSubmitting] = useState(false);
  const [quote,setQuote]=useState(null),[quoteAmount,setQuoteAmount]=useState('');
  const quoteRequest=useRef(null);
  const policy=fundingPath?.fundingPath?.pricing,reviewed=policy?.source==='reviewed';
  const code=fundingPath?.fundingPath?.currencyCode||'USD';
  const quotedMinor=parseCreditMajorAmount(quoteAmount,code)||0;
  const feePreview=reviewed&&quotedMinor>0?Number((BigInt(quotedMinor)*BigInt(policy.feeBps)+5000n)/10000n):null;

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    setFundingPath(null);
    try {
      const data = await getCreditFundingPath(restaurant.id);
      setFundingPath(data);
    } catch (error) {
      setLoadError(apiErrorMessage(error, t('creditFunding.loadFailed', 'Unable to load funding options.')));
    } finally {
      setLoading(false);
    }
  }, [restaurant.id, t]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setProof(null); setAmount(''); setReference(''); setNote(''); requestRef.current=null;setQuote(null);setQuoteAmount('');quoteRequest.current=null; }, [restaurant.id]);

  // Already funded: nothing to do.
  if (!loading && approval?.fundingStatus === 'funded') return null;
  // Not yet approved: funding comes after approval.
  if (!loading && approval && approval.status !== 'approved') return null;

  const handleProofSelect = (event) => {
    setProof(event.target.files?.[0] || null);
  };

  const acceptQuote=async(event)=>{
    event.preventDefault();if(!reviewed||quotedMinor<policy.minPurchaseMinor||quotedMinor>policy.maxPurchaseMinor||submitting||feePreview===null)return;
    const expectedPricing={pricingPolicyVersion:policy.version,feeCents:feePreview,issuableCents:quotedMinor-feePreview};
    const fingerprint=JSON.stringify([restaurant.id,quotedMinor,expectedPricing]);
    if(quoteRequest.current?.fingerprint!==fingerprint)quoteRequest.current={fingerprint,id:crypto.randomUUID()};
    setSubmitting(true);
    try{const q=await createCreditFundingQuote({restaurantId:restaurant.id,amountCents:quotedMinor,requestId:quoteRequest.current.id,expectedPricing});
     if(!q?.id||q.amountCents!==quotedMinor||q.feeCents!==feePreview||q.issuableCents!==expectedPricing.issuableCents||q.pricingPolicyVersion!==policy.version)throw Error('quote terms mismatch');
     setQuote(q);
    }catch(error){toast.error(apiErrorMessage(error,text.quoteRequired));await load();}
    finally{setSubmitting(false);}
  };
  const handleSubmitProof = async (event) => {
    event.preventDefault();
    const amountCents=quote?.amountCents??parseCreditMajorAmount(amount,code);
    if(reviewed&&!quote){toast.error(text.quoteRequired);return;}
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
      toast.error(t('creditFunding.validAmount', 'Enter a valid funding amount.'));
      return;
    }
    if (!proof && !reference.trim()) {
      toast.error(t('creditFunding.proofRequired', 'Upload proof of payment or enter a reference.'));
      return;
    }
    setSubmitting(true);
    try {
      const intent=JSON.stringify([restaurant.id,amountCents,fundingPath?.fundingPath?.currencyCode,reference.trim(),note.trim(),quote?.id]);
      if(requestRef.current?.intent!==intent||requestRef.current?.file!==proof) requestRef.current={intent,file:proof,key:crypto.randomUUID()};
      await submitCreditFundingProof({
        restaurantId: restaurant.id,
        amountCents,
        currencyCode: quote?.currencyCode||fundingPath?.fundingPath?.currencyCode||'USD',
        proofFile: proof || undefined,
        reference: reference.trim() || undefined,
        note: note.trim() || undefined,
        idempotencyKey: requestRef.current.key,
        fundingQuoteId:quote?.id||undefined,
      });
      toast.success(t('creditFunding.submitted', 'Funding proof submitted for review.'));
      setAmount('');
      setReference('');
      setNote('');
      setProof(null);
      if(proofInputRef.current) proofInputRef.current.value="";
      requestRef.current=null;setQuote(null);setQuoteAmount('');quoteRequest.current=null;
      load();
      onFunded?.();
    } catch (error) {
      toast.error(apiErrorMessage(error, t('creditFunding.submitFailed', 'Could not submit funding proof.')));
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return <div className="fd-credit-funding-panel"><p role="status">{t('creditFunding.loading', 'Loading funding options…')}</p></div>;
  }

  const method = fundingPath?.fundingPath?.method;
  const instructions = fundingPath?.fundingPath?.instructions;

  if (loadError || !['stripe','manual'].includes(method)) {
    return <div className="fd-credit-funding-panel" role="alert">{loadError || t('creditFunding.loadFailed', 'Unable to load funding options.')} <button type="button" className="fd-btn fd-btn-secondary" onClick={load} data-track-private>{commonT('merchantFinance.retry','Retry')}</button></div>;
  }
  return (
    <div className="fd-credit-funding-panel" role="region" aria-label={t('creditFunding.title', 'Fund your credit reserve')}>
      <h3>{t('creditFunding.title', 'Fund your credit reserve')}</h3>
      <p className="fd-credit-funding-lede">
        {t('creditFunding.lede', 'Your approval is almost complete. Fund your OxSteed Credit reserve to start issuing restaurant credit.')}
      </p>

      {method === 'stripe' && (
        <div className="fd-credit-funding-stripe">
          <p>{t('creditFunding.stripeBody', 'Pay securely by card via Stripe. Your reserve is credited automatically once payment succeeds.')}</p>
          {/* The Stripe checkout button lives in RestaurantCreditReservePanel (Phase 4 flow). */}
          <p className="fd-credit-funding-hint">{t('creditFunding.stripeHint', 'Use the reserve purchase panel below to fund by card.')}</p>
        </div>
      )}

      {(method === 'manual'||fundingPath?.fundingQuotes?.length>0||quote) && (
        <div className="fd-credit-funding-manual">
          {!!fundingPath?.fundingQuotes?.length&&<label>{text.select}<select value={quote?.id||''} disabled={submitting} onChange={e=>setQuote(fundingPath.fundingQuotes.find(q=>q.id===e.target.value)||null)}><option value="">—</option>{fundingPath.fundingQuotes.map(q=><option key={q.id} value={q.id}>{formatFoodMoney(q.amountCents,q.currencyCode)} · {q.expiresAt}</option>)}</select></label>}
          {method==='manual'&&reviewed&&!quote&&instructions&&<form onSubmit={acceptQuote} data-track-private>
            <p>{text.quoteRequired}</p><label>{t('creditFunding.amount','Amount you sent')} ({code})<input inputMode="decimal" required value={quoteAmount} onChange={e=>setQuoteAmount(e.target.value)} disabled={submitting}/></label>
            {feePreview!==null&&<p>{text.fee}: {formatFoodMoney(feePreview,code)} · {text.net}: {formatFoodMoney(quotedMinor-feePreview,code)}</p>}
            <button disabled={submitting||quotedMinor<policy.minPurchaseMinor||quotedMinor>policy.maxPurchaseMinor} data-track-private>{text.quote}</button>
          </form>}
          {quote&&<div className="fd-card-meta"><bdi>{quote.id}</bdi><p>{text.fee}: {formatFoodMoney(quote.feeCents,quote.currencyCode)} · {text.net}: {formatFoodMoney(quote.issuableCents,quote.currencyCode)}</p>
           <p>{text.quoteUntil}: <bdi>{quote.expiresAt}</bdi></p><p>{text.quoteOnly}</p></div>}
          {instructions&&(!reviewed&&!quote||quote&&Date.parse(quote.expiresAt)>Date.now()) ? (
            <div className="fd-credit-funding-instructions">
              <strong>{t('creditFunding.sendTo', 'Send your payment to:')}</strong>
              <p style={{ whiteSpace: 'pre-wrap' }}>{instructions.instructions}</p>
              {instructions.qrUrl && (
                <img src={instructions.qrUrl} alt={t('creditFunding.qrAlt', 'Payment QR code')} className="fd-credit-funding-qr" />
              )}
              {instructions.referenceHint && (
                <p className="fd-credit-funding-hint">{instructions.referenceHint}</p>
              )}
            </div>
          ) : !instructions ? (
            <p className="fd-credit-funding-hint">
              {t('creditFunding.noInstructions', 'Manual funding is not yet configured for your country. Please contact OxSteed support.')}
            </p>
          ):null}

          {(quote||instructions&&!reviewed) && (
            <form onSubmit={handleSubmitProof} className="fd-credit-funding-form" data-track-private>
              <label>
                <span>{t('creditFunding.amount', 'Amount you sent')} {fundingPath?.fundingPath?.currencyCode && <bdi>({fundingPath.fundingPath.currencyCode})</bdi>}</span>
                {quote?<bdi>{formatFoodMoney(quote.amountCents,quote.currencyCode)}</bdi>:<input inputMode="decimal" required value={amount} onChange={(e)=>setAmount(e.target.value)} placeholder="0.00"/>}
              </label>
              <label>
                <span>{t('creditFunding.proof', 'Proof of payment')}</span>
                <input ref={proofInputRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf" onChange={handleProofSelect} disabled={submitting} />
                {proof?.name && <span className="fd-credit-funding-proof-name">{proof.name}</span>}
              </label>
              <label>
                <span>{t('creditFunding.reference', 'Payment reference (optional)')}</span>
                <input
                  value={reference} onChange={(e) => setReference(e.target.value)}
                  maxLength={160}
                  placeholder={t('creditFunding.referencePlaceholder', 'Transaction ID or reference number')}
                />
              </label>
              <label>
                <span>{t('creditFunding.note', 'Note (optional)')}</span>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />
              </label>
              <button type="submit" disabled={submitting} className="fd-btn-primary" data-track-private>
                {submitting
                  ? t('creditFunding.submitting', 'Submitting…')
                  : t('creditFunding.submit', 'Submit for verification')}
              </button>
              <p className="fd-credit-funding-hint">
                {t('creditFunding.reviewNote', 'OxSteed reviews your proof and credits your reserve once verified.')}
              </p>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
