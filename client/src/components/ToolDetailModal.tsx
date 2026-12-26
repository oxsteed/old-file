import React, { useEffect, useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { X, MessageCircle, User, Star, MapPin, HelpCircle, Calendar, HardHat, ChevronLeft, ChevronRight } from 'lucide-react';
import ToolReviewsList from './ToolReviewsList';
import BookingModal from './BookingModal';
import { listedRentalMoney,actualRentalAmount,knownRentalCurrency } from './toolDirectory/listedRentalMoney';
import useToolDialog from './toolDirectory/useToolDialog';
import useAuth from '../hooks/useAuth';
import {translateToolDirectoryCategory} from '../utils/toolRentalsTaxonomy';
import './ToolDetailModal.css';

interface ToolDetailModalProps {
  tool: {
    id: number;
    name: string;
    category: string;
    condition: string;
    location_city: string;
    daily_rate: number;
    currency?: string | null;
    deposit_amount?: number;
    requires_deposit?: boolean;
    replacement_value?: number;
    owner_rules?: string;
    accessories?: Array<{name:string;quantity:number}>;
    condition_checklist?: string[];
    equipment_version?: number;
    owner_custom_terms?: string;
    weekly_rate?: number;
    monthly_rate?: number;
    pickup_only?: boolean;
    delivery_available?: boolean;
    image_url?: string;
    // 559: full gallery; the first photo is the cover (image_url).
    image_gallery?: string[];
    description?: string;
    is_available: boolean;
    // G11-B4 (D-611): a previous rental is overdue and unreturned; the
    // tool cannot be booked on any dates until the return is recorded.
    overdue_unreturned?: boolean;
    owner_name?: string;
    first_name?: string;
    last_name?: string;
    avatar_url?: string;
    owner_rating?: number;
    avg_rating?: number;
    review_count?: number;
    owner_id?: number;
  };
  isOpen: boolean;
  initialStart?:string;
  initialEnd?:string;
  onClose: () => void;
  onMessage: (userId: number) => void;
  onViewProfile: (userId: number) => void;
}

const ToolDetailModal: React.FC<ToolDetailModalProps> = ({
  tool,
  isOpen,initialStart,initialEnd,
  onClose,
  onMessage,
  onViewProfile,
}) => {
  const { t,i18n } = useTranslation();
  const {user}=useAuth();
  const panel=useRef<HTMLDivElement>(null);
  const [showConditionTooltip, setShowConditionTooltip] = useState(false);
  const [isBookingModalOpen, setIsBookingModalOpen] = useState(false);
  const viewport=useToolDialog(isOpen,onClose,panel);
  useEffect(()=>{if(panel.current)panel.current.inert=isBookingModalOpen;},[isBookingModalOpen]);
  const ownListing=Boolean(user&&String(user.id)===String(tool.owner_id));
  const priceKnown=Boolean(knownRentalCurrency(tool.currency)&&actualRentalAmount(tool.daily_rate)&&Number(tool.daily_rate)>0&&(tool.requires_deposit!==true||actualRentalAmount(tool.deposit_amount)));
  const money=(v:number|string|null|undefined)=>listedRentalMoney(v,tool.currency,i18n.language,t('toolRentalsDir.compareNotListed'),t('toolRentalsDir.currencyUnknown'));
  // 559: gallery viewer state. The gallery is the stored image_gallery
  // when present, else the single cover image for older rows.
  const gallery = Array.isArray(tool.image_gallery) && tool.image_gallery.length > 0
    ? tool.image_gallery
    : (tool.image_url ? [tool.image_url] : []);
  const [galleryIndex, setGalleryIndex] = useState(0);
  useEffect(() => { setGalleryIndex(0); }, [tool.id]);
  const safeGalleryIndex = gallery.length === 0 ? 0 : Math.min(galleryIndex, gallery.length - 1);

  if (!isOpen) return null;

  const ownerName = tool.owner_name || tool.first_name || 'Unknown';
  const ownerInitials = ownerName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('');

  const normalizedCondition=(condition:string)=>{const raw=String(condition||'').toLowerCase();return ['new','like new','excellent'].includes(raw)?'excellent':raw;};
  const conditionKey=normalizedCondition(tool.condition);
  const conditionLabel=['excellent','good','fair','poor'].includes(conditionKey)?t('toolRentalsDir.condition.'+conditionKey):tool.condition||t('toolRentalsDir.compareNotListed');
  const getConditionColor = (condition: string) => {
    const conditionMap: Record<string, string> = {
      'excellent': 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100',
      'good': 'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-100',
      'fair': 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-100',
      'poor': 'bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-100',
    };
    return conditionMap[normalizedCondition(condition)] || 'bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-100';
  };

  const getConditionTooltip = (condition: string) => {
    const conditionMap: Record<string, string> = {
      'excellent': t('toolRentals.conditionExcellent'),
      'good': t('toolRentals.conditionGood'),
      'fair': t('toolRentals.conditionFair'),
      'poor': t('toolRentals.conditionPoor'),
    };
    return conditionMap[normalizedCondition(condition)] || '';
  };

  return (
    <div className="tool-modal-overlay ox-tools-dialog" style={viewport||undefined} onClick={e=>{if(e.target===e.currentTarget&&!isBookingModalOpen)onClose();}}>
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal={!isBookingModalOpen} aria-label={tool.name} aria-hidden={isBookingModalOpen?true:undefined} className="tool-modal-content" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="tool-modal-header">
          <h2 className="tool-modal-title">{tool.name}</h2>
          <button onClick={onClose} className="tool-modal-close-btn" aria-label={t('common.close')} data-track="ui.4e0d6dfc95.1">
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="tool-modal-body">
          {/* Gallery (559): main photo + thumbnail strip, not just the cover */}
          {gallery.length > 0 && (
            <div className="tool-modal-gallery">
              <div className="tool-modal-image-container">
                <img
                  src={gallery[safeGalleryIndex]}
                  alt={t('toolRentals.galleryPhotoAlt', { index: safeGalleryIndex + 1, count: gallery.length })}
                  className="tool-modal-image"
                />
                {gallery.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setGalleryIndex((safeGalleryIndex - 1 + gallery.length) % gallery.length)}
                      className="tool-modal-gallery-nav tool-modal-gallery-prev"
                      aria-label={t('toolRentals.galleryPrevious')} data-track="ui.4e0d6dfc95.5"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setGalleryIndex((safeGalleryIndex + 1) % gallery.length)}
                      className="tool-modal-gallery-nav tool-modal-gallery-next"
                      aria-label={t('toolRentals.galleryNext')} data-track="ui.4e0d6dfc95.6"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                    <span className="tool-modal-gallery-count">
                      {safeGalleryIndex + 1} / {gallery.length}
                    </span>
                    {safeGalleryIndex === 0 && (
                      <span className="tool-modal-gallery-cover">{t('toolRentals.galleryCover')}</span>
                    )}
                  </>
                )}
              </div>
              {gallery.length > 1 && (
                <div className="tool-modal-gallery-thumbs" role="list" aria-label={t('toolRentals.galleryTitle')}>
                  {gallery.map((url, thumbIndex) => (
                    <button
                      key={`${thumbIndex}-${url}`}
                      type="button"
                      role="listitem"
                      onClick={() => setGalleryIndex(thumbIndex)}
                      className={`tool-modal-gallery-thumb${thumbIndex === safeGalleryIndex ? ' tool-modal-gallery-thumb-active' : ''}`}
                      aria-label={t('toolRentals.galleryPhotoAlt', { index: thumbIndex + 1, count: gallery.length })}
                      aria-current={thumbIndex === safeGalleryIndex} data-track="ui.4e0d6dfc95.7"
                    >
                      <img src={url} alt="" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Main Info */}
          <div className="tool-modal-info">
            <div className="tool-modal-category-condition">
              <span className="tool-modal-category">{translateToolDirectoryCategory(t,tool.category)}</span>
              <div className="tool-modal-condition-wrapper">
                <span className={`tool-modal-condition ${getConditionColor(tool.condition)}`}>
                  {conditionLabel}
                </span>
                {getConditionTooltip(tool.condition) && (
                  <div className="tool-modal-condition-tooltip-trigger">
                    <button type="button" aria-expanded={showConditionTooltip} aria-label={getConditionTooltip(tool.condition)} onClick={()=>setShowConditionTooltip(v=>!v)} data-track="ui.4e0d6dfc95.8">
                      <HelpCircle className="w-3.5 h-3.5 text-fg-gray-muted" aria-hidden="true" />
                    </button>
                    {showConditionTooltip && <p className="tool-modal-condition-tooltip" role="note">{getConditionTooltip(tool.condition)}</p>}
                  </div>
                )}
              </div>
            </div>

            {/* Location */}
            <div className="tool-modal-location">
              <MapPin className="w-4 h-4" />
              <span>{tool.location_city}</span>
            </div>

            {/* Description */}
            {tool.description && (
              <div className="tool-modal-description">
                <h3 className="tool-modal-section-title">{t('common.description')}</h3>
                <p>{tool.description}</p>
              </div>
            )}

            {/* Pricing */}
            <div className="tool-modal-pricing">
              <h3 className="tool-modal-section-title">{t('toolRentals.pricing')}</h3>
              <div className="tool-modal-price-list">
                {actualRentalAmount(tool.daily_rate) && (
                  <div className="tool-modal-price-item">
                    <span>{t('toolRentals.perDay')}</span>
                    <span className="tool-modal-price-value">{money(tool.daily_rate)}</span>
                  </div>
                )}
                {actualRentalAmount(tool.weekly_rate) && (
                  <div className="tool-modal-price-item">
                    <span>{t('toolRentals.perWeek')}</span>
                    <span className="tool-modal-price-value">{money(tool.weekly_rate)}</span>
                  </div>
                )}
                {actualRentalAmount(tool.monthly_rate) && (
                  <div className="tool-modal-price-item">
                    <span>{t('toolRentals.perMonth')}</span>
                    <span className="tool-modal-price-value">{money(tool.monthly_rate)}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Owner - Horizontal Layout */}
            <div className="tool-modal-owner">
              <h3 className="tool-modal-section-title">{t('toolRentals.owner')}</h3>
              <div className="tool-modal-owner-card-horizontal">
                {/* Left: Avatar + Name + Rating */}
                <div className="tool-modal-owner-info-group">
                  {tool.avatar_url ? (
                    <img src={tool.avatar_url} alt={ownerName} className="tool-modal-owner-avatar" />
                  ) : (
                    <div className="tool-modal-owner-avatar-placeholder">
                      {ownerInitials}
                    </div>
                  )}
                  <div className="tool-modal-owner-text">
                    <p className="tool-modal-owner-name">{ownerName}</p>
                  </div>
                </div>

                {/* Right: Action Buttons */}
                <div className="tool-modal-owner-actions-horizontal">
                  <button
                    disabled={!tool.owner_id||ownListing} onClick={() => tool.owner_id && onMessage(tool.owner_id)}
                    className="tool-modal-action-btn tool-modal-message-btn" data-track="ui.4e0d6dfc95.2"
                  >
                    <MessageCircle className="w-4 h-4" />
                    {t('toolRentals.inquireAboutRental')}
                  </button>
                  <button
                    disabled={!tool.owner_id} onClick={() => tool.owner_id && onViewProfile(tool.owner_id)}
                    className="tool-modal-action-btn tool-modal-profile-btn" data-track="ui.4e0d6dfc95.3"
                  >
                    <User className="w-4 h-4" />
                    {t('toolRentals.viewProfile')}
                  </button>
                </div>
              </div>
            </div>

            {/* Availability */}
            <div className="tool-modal-availability">
              {!tool.is_available && (
                <div className="tool-modal-unavailable-notice">
                  {t('toolRentals.unavailableNotice')}
                </div>
              )}
              {/* G11-B4 (D-611): the tool is out on an overdue rental; the
                  renter sees why it cannot be booked instead of a dead end. */}
              {tool.is_available && tool.overdue_unreturned === true && (
                <div className="tool-modal-unavailable-notice">
                  {t('toolRentals.previousRentalOverdue')}
                </div>
              )}
              {tool.is_available&&tool.overdue_unreturned!==true&&!priceKnown&&<p role="note">{t('toolRentalsDir.priceUnavailable')}</p>}
              {tool.is_available&&tool.overdue_unreturned!==true&&ownListing&&<p role="note">{t('toolRentalsDir.ownListing')}</p>}
              {tool.is_available&&tool.overdue_unreturned!==true&&priceKnown&&!ownListing&&!user&&<Link className="tool-modal-booking-btn" to={'/login?next='+encodeURIComponent('/tool-rentals/'+tool.id)}>{t('toolRentalsDir.signInBooking')}</Link>}
              {tool.is_available && tool.overdue_unreturned !== true && priceKnown && !ownListing && user && (
                <button
                  onClick={() => setIsBookingModalOpen(true)}
                  className="tool-modal-booking-btn"
                  disabled={!tool.is_available} data-track="ui.4e0d6dfc95.4"
                >
                  <Calendar className="w-4 h-4" />
                  {t('toolRentals.booking')}
                </button>
              )}
            </div>

            {/* Reviews Section */}
            <ToolReviewsList
              toolId={tool.id}
              avgRating={Number(tool.avg_rating) || 0}
              reviewCount={tool.review_count ?? 0}
            />

            {/* Operator upsell: renting the tool is step one, hiring someone to run it is step two */}
            <Link to="/helpers" className="tool-modal-operator-upsell">
              <HardHat className="w-5 h-5" aria-hidden="true" />
              <span className="tool-modal-operator-upsell-text">
                <strong>{t('toolRentals.hireOperatorTitle', { defaultValue: 'Need someone to operate it?' })}</strong>
                <span>{t('toolRentals.hireOperatorCta', { defaultValue: 'Hire a helper for this job' })}</span>
              </span>
            </Link>
          </div>
        </div>
      </div>

      {/* Booking Modal */}
      {isBookingModalOpen && <BookingModal key={tool.id} tool={tool} initialStart={initialStart} initialEnd={initialEnd} isOpen={isBookingModalOpen} onClose={() => setIsBookingModalOpen(false)} />}
    </div>
  );
};

export default ToolDetailModal;
