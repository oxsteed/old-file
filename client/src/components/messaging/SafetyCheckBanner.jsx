import { useTranslation } from 'react-i18next';
import './MsgTrust.css';

// Item 57: safety check shown in the composer before a phone number or
// address leaves the platform. "Keep it in OxSteed" strips the detected
// details and sends the cleaned text; "Send anyway" sends as written.
export default function SafetyCheckBanner({ detected, onKeepInOxSteed, onSendAnyway, onCancel }) {
  const { t } = useTranslation();
  const detail = detected?.phone && detected?.address
    ? t('msgTrust.safety.foundBoth')
    : detected?.phone
      ? t('msgTrust.safety.foundPhone')
      : t('msgTrust.safety.foundAddress');
  return (
    <div className="msg-trust-safety-banner" role="alert">
      <p className="msg-trust-safety-title">{t('msgTrust.safety.title')}</p>
      <p className="msg-trust-safety-text">{detail}</p>
      <p className="msg-trust-safety-text">{t('msgTrust.safety.body')}</p>
      <div className="msg-trust-safety-actions">
        <button type="button" className="msg-trust-btn msg-trust-btn-primary" onClick={onKeepInOxSteed} data-track="ui.546dcec27b.1">
          {t('msgTrust.safety.keepInOxSteed')}
        </button>
        <button type="button" className="msg-trust-btn" onClick={onSendAnyway} data-track="ui.546dcec27b.2">
          {t('msgTrust.safety.sendAnyway')}
        </button>
        <button type="button" className="msg-trust-btn msg-trust-btn-quiet" onClick={onCancel} data-track="ui.546dcec27b.3">
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}
