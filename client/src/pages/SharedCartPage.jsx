import { useState, useEffect } from 'react';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import PageMeta from '../components/PageMeta';
import PageLoadingState from '../components/PageLoadingState';
import WorkList from '../components/workList/WorkList';
import { shareApi } from '../api/marketplaceApi';
import { useAuth } from '../context/AuthContext';
import '../styles/SharedCartPage.css';
import { formatMoney } from '../shared/money.js';
import { marketplaceCategoryLabel } from '../utils/marketplaceCategories';
import approvedMaterialsText from '../utils/approvedMaterialsText';

// D-3201 (WorkList reuse + money truth): the shared cart is a review-and-
// decide list, so it renders through the shared work-list + decision rail
// like Parts (D-3197) and the shopping cart. The bespoke item/summary
// markup and its invented flat 10% tax are deleted: tax is computed at
// checkout from the funding source, so the rail shows it unknown, never
// as a made-up number. Currency comes from the server cart row.
export default function SharedCartPage() {
  const { shareToken, sharedCartId } = useParams();
  const { user, loading } = useAuth();
  return <SharedCartReview key={JSON.stringify([shareToken, sharedCartId, user?.id || null, loading])} />;
}
function SharedCartReview() {
  const { t, i18n } = useTranslation();
  const { shareToken, sharedCartId } = useParams();
  const { user, loading: authLoading } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [revisionTick, setRevisionTick] = useState(0);
  const [cart, setCart] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isApproving, setIsApproving] = useState(false);
  const [showApprovalForm, setShowApprovalForm] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState('');
  const [approved, setApproved] = useState(false);
  const [checkoutState,setCheckoutState]=useState(null);
  const [checkoutFailed,setCheckoutFailed]=useState(false);
  const [preparing,setPreparing]=useState(false);
  const text=approvedMaterialsText(i18n.resolvedLanguage||i18n.language);

  useEffect(() => {
    let cancelled = false;
    const loadSharedCart = async () => {
      setLoading(true);
      try {
        const response = sharedCartId
          ? await shareApi.viewSharedCartById(sharedCartId)
          : await shareApi.viewSharedCart(shareToken);
        if (cancelled) return;
        setCart(response.data);
        setItems(response.data.items || []);
        setError(null);
        setCheckoutState(null);setCheckoutFailed(false);setApproved(false);
        if(user?.id&&response.data.customerId&&response.data.sharedCartId){
          try{const state=await shareApi.getApprovedCheckout(response.data.sharedCartId);
            if(cancelled)return;
            if(typeof state.data?.approved!=='boolean')throw Error();
            setCheckoutState(state.data);setApproved(state.data.approved);
          }catch{if(!cancelled)setCheckoutFailed(true);}
        }
        if (user?.id && response.data.sharedCartId) {
          try {
            const key = `ox.shared-cart-note:${response.data.sharedCartId}`;
            const draft = JSON.parse(sessionStorage.getItem(key) || 'null');
            sessionStorage.removeItem(key);
            if (draft && Date.now() - draft.at < 10 * 60 * 1000) setApprovalNotes(String(draft.notes || ''));
          } catch { /* note draft is optional */ }
        }
      } catch (err) {
        if (cancelled) return;
        const message =
          err.response?.data?.error || t('marketplace.failedToLoadCart');
        setError(message);
        toast.error(message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    if (shareToken || sharedCartId) {
      loadSharedCart();
    }
    return () => { cancelled = true; };
  }, [shareToken, sharedCartId, t, user?.id, revisionTick]);

  const handleApproveCart = async () => {
    if (!user?.id) {
      try {
        if (cart?.sharedCartId && approvalNotes) sessionStorage.setItem(`ox.shared-cart-note:${cart.sharedCartId}`, JSON.stringify({notes:approvalNotes,at:Date.now()}));
      } catch { /* sign-in still available */ }
      navigate('/login', { state: { from: { pathname: location.pathname, search: location.search } } });
      return;
    }
    if (!cart?.reviewRevision || isApproving) return;
    setIsApproving(true);
    try {
      if (sharedCartId) await shareApi.approveCartById(sharedCartId, approvalNotes, cart.reviewRevision);
      else await shareApi.approveCart(shareToken, approvalNotes, cart.reviewRevision);
      setApproved(true);
      if(cart?.customerId){try{const state=await shareApi.getApprovedCheckout(cart.sharedCartId);if(state.data?.approved!==true)throw Error();setCheckoutState(state.data);setCheckoutFailed(false);}catch{setCheckoutFailed(true);}}
      toast.success(t('marketplace.cartApproved'));
      setShowApprovalForm(false);
    } catch (err) {
      if (err.response?.data?.code === 'shared_cart_review_required') {
        setShowApprovalForm(false);
        setRevisionTick(tick => tick + 1);
      }
      const message =
        err.response?.data?.error || t('common.errorUpdating');
      toast.error(message);
    } finally {
      setIsApproving(false);
    }
  };

  const prepareCheckout=async()=>{
    if(preparing||!checkoutState?.approved||!cart?.customerId)return;
    setPreparing(true);setCheckoutFailed(false);
    try{const result=await shareApi.prepareApprovedCheckout(cart.sharedCartId,checkoutState.reviewRevision);
      if(!result.data?.cartId||result.data.reviewRevision!==checkoutState.reviewRevision)throw Error();
      navigate(`/checkout/${encodeURIComponent(result.data.cartId)}`);
    }catch{setCheckoutFailed(true);}
    finally{setPreparing(false);}
  };

  if (loading) {
    return <PageLoadingState />;
  }

  if (error) {
    return (
      <div className="scp-page-error" role="alert">
        <XCircle className="scp-page-error-icon" />
        <h1>{t('marketplace.cartNotFound')}</h1>
        <p>{error}</p>
      </div>
    );
  }

  if (approved) {
    return (
      <div className="scp-page-success" role="status">
        <CheckCircle className="scp-page-success-icon" />
        <h1>{t('marketplace.thanksForApproving')}</h1>
        {checkoutState?.approved&&!checkoutState.status&&<p>{text.noCharge}</p>}
        {checkoutState?.payerRole&&<p>{text.payer}: {t(checkoutState.payerRole==='customer'?'common.customer':'common.helper')}</p>}
        {checkoutState?.status&&<p>{t('common.status')}: {['pending','paid','processing','completed','cancelled','refunded'].includes(checkoutState.status)?t(`lifePages.order.statuses.${checkoutState.status}`):t('common.unknown')}</p>}
        {checkoutState?.delayed&&<p>{text.delayed}</p>}
        {checkoutState?.orderId&&<a href={`/marketplace/orders/${encodeURIComponent(checkoutState.orderId)}`} data-track-private>{t('checkout.viewOrder')}</a>}
        {checkoutState?.approved&&(!checkoutState.payerRole||checkoutState.checkoutCartId)&&<button type="button" disabled={preparing} onClick={prepareCheckout} data-track-private>{text.prepare}</button>}
        {checkoutFailed&&<p role="alert">{text.unavailable}</p>}
        {checkoutFailed&&<button type="button" onClick={()=>setRevisionTick(tick=>tick+1)} data-track-private>{t('common.retry')}</button>}
      </div>
    );
  }

  const currency = cart?.cart?.currency || 'USD';
  const subtotal = items.reduce(
    (sum, item) => sum + (item.unit_price_cents || 0) * item.quantity,
    0
  );

  return (
    <>
      <PageMeta
        title={cart?.cart?.name || t('marketplace.sharedCart')}
        description={t('marketplace.reviewingCartDescription')}
      />

      <div className="scp-page-container">
        <WorkList
          title={cart?.cart?.name || t('marketplace.sharedCart')}
          subtitle={cart?.cart?.description || null}
          rows={items.map((item) => ({
            id: item.id,
            imageUrl: item.product_image_url,
            title: item.product_name,
            note: item.notes || null,
            contextLabel: item.category
              ? marketplaceCategoryLabel(t, item.category)
              : null,
            quantity: item.quantity,
            editable: false,
            unitLabel: formatMoney(item.unit_price_cents || 0, currency, i18n.language),
            lineLabel: formatMoney(
              (item.unit_price_cents || 0) * item.quantity,
              currency,
              i18n.language
            ),
          }))}
          emptyLabel={t('marketplace.noItems')}
          rail={{
            lines: [
              {
                label: t('marketplace.subtotal'),
                value: formatMoney(subtotal, currency, i18n.language),
                emphasis: true,
              },
              { label: t('partsList.taxUnknown'), unknown: true },
            ],
            note: user?.id ? t('marketplace.youCanReviewAndApproveThisCart') : t('marketplace.signInToApproveCart', 'Sign in to approve this cart. You can review it first.'),
            // Orderable-only: an empty cart has nothing to approve, so
            // the primary action does not render at all.
            primary: items.length === 0 || cart?.unsupportedVariants
              ? null
              : showApprovalForm
                ? {
                    label: user?.id ? t('common.approve') : t('auth.signIn'),
                    disabled: authLoading,
                    onClick: handleApproveCart,
                    loading: isApproving,
                  }
                : {
                    label: t('marketplace.approveAndProceed'),
                    onClick: () => setShowApprovalForm(true),
                    disabled: authLoading,
                  },
            secondary: showApprovalForm
              ? {
                  label: t('common.cancel'),
                  onClick: () => setShowApprovalForm(false),
                  disabled: isApproving,
                }
              : null,
          }}
        >
          {(checkoutFailed||cart?.unsupportedVariants)&&<p role="status">{text.unavailable}</p>}
          {showApprovalForm ? (
            <div className="scp-page-approval-form">
              <label htmlFor="scp-approval-notes">
                {t('marketplace.optionalNotes')}
              </label>
              <textarea
                id="scp-approval-notes"
                value={approvalNotes}
                onChange={(e) => setApprovalNotes(e.target.value)}
                placeholder={t('marketplace.addOptionalNotes')}
                rows="3"
                className="scp-page-notes-textarea"
              />
            </div>
          ) : null}
        </WorkList>

        <div className="scp-page-footer-note">
          <p>{t('marketplace.thisCartIsBeingSharedWithYou')}</p>
        </div>
      </div>
    </>
  );
}
