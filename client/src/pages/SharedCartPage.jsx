import { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import PageMeta from '../components/PageMeta';
import PageLoadingState from '../components/PageLoadingState';
import WorkList from '../components/workList/WorkList';
import { shareApi } from '../api/marketplaceApi';
import '../styles/SharedCartPage.css';
import { formatMoney } from '../shared/money.js';
import { marketplaceCategoryLabel } from '../utils/marketplaceCategories';

// D-3201 (WorkList reuse + money truth): the shared cart is a review-and-
// decide list, so it renders through the shared work-list + decision rail
// like Parts (D-3197) and the shopping cart. The bespoke item/summary
// markup and its invented flat 10% tax are deleted: tax is computed at
// checkout from the funding source, so the rail shows it unknown, never
// as a made-up number. Currency comes from the server cart row.
export default function SharedCartPage() {
  const { t, i18n } = useTranslation();
  const { shareToken, sharedCartId } = useParams();
  const [cart, setCart] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isApproving, setIsApproving] = useState(false);
  const [showApprovalForm, setShowApprovalForm] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState('');
  const [approved, setApproved] = useState(false);

  useEffect(() => {
    const loadSharedCart = async () => {
      try {
        const response = sharedCartId
          ? await shareApi.viewSharedCartById(sharedCartId)
          : await shareApi.viewSharedCart(shareToken);
        setCart(response.data);
        setItems(response.data.items || []);
        setError(null);
      } catch (err) {
        const message =
          err.response?.data?.error || t('marketplace.failedToLoadCart');
        setError(message);
        toast.error(message);
      } finally {
        setLoading(false);
      }
    };

    if (shareToken || sharedCartId) {
      loadSharedCart();
    }
  }, [shareToken, sharedCartId, t]);

  const handleApproveCart = async () => {
    setIsApproving(true);
    try {
      if (sharedCartId) await shareApi.approveCartById(sharedCartId, approvalNotes);
      else await shareApi.approveCart(shareToken, approvalNotes);
      setApproved(true);
      toast.success(t('marketplace.cartApproved'));
      setShowApprovalForm(false);
    } catch (err) {
      const message =
        err.response?.data?.error || t('common.errorUpdating');
      toast.error(message);
    } finally {
      setIsApproving(false);
    }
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
        <p>{t('marketplace.yourApprovalHasBeenRecorded')}</p>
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
            note: t('marketplace.youCanReviewAndApproveThisCart'),
            // Orderable-only: an empty cart has nothing to approve, so
            // the primary action does not render at all.
            primary: items.length === 0
              ? null
              : showApprovalForm
                ? {
                    label: t('common.approve'),
                    onClick: handleApproveCart,
                    loading: isApproving,
                  }
                : {
                    label: t('marketplace.approveAndProceed'),
                    onClick: () => setShowApprovalForm(true),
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
