import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import '../../styles/FoodExperience.css';
import '../../styles/FoodFinanceExperience.css';
import './ConsumerCreditExperience.css';

// A native dialog keeps focus inside and restores the triggering control.
// It is only mounted during the existing transaction workflow.
export default function CreditExperienceModal({ title, subtitle, restaurantName, onClose, children }) {
  const { t } = useTranslation('credit');
  const dialog = useRef(null);
  useEffect(() => {
    const node = dialog.current;
    const opener = document.activeElement;
    if (node && !node.open) node.showModal();
    node?.querySelector('.credit-modal-close')?.focus();
    return () => {
      if (node?.open) node.close();
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog ref={dialog} className="credit-modal cc-native-modal food-experience food-experience--finance cc-experience" aria-label={title} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === dialog.current) { const rect = dialog.current.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose(); } }}>
      <button type="button" className="credit-modal-close" onClick={onClose} aria-label={t('restaurantWallet.close')} data-track-private><X size={20} aria-hidden="true" /></button>
      <p className="credit-eyebrow">{restaurantName || t('restaurantWallet.restaurantCredit')}</p>
      <h2>{title}</h2>
      {subtitle && <p className="credit-modal-subtitle">{subtitle}</p>}
      {children}
    </dialog>
  );
}
