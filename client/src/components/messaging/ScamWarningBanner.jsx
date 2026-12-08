import { useTranslation } from 'react-i18next';
import './MsgTrust.css';

// Item 53: scam and phishing warning banner. Shown above the thread when an
// inbound message from an unverified counterpart contains a link or a
// payment request. Warning only: it never blocks sending.
export default function ScamWarningBanner({ onReport, onDismiss }) {
  const { t } = useTranslation();
  return (
    <div className="msg-trust-scam-banner" role="alert">
      <span className="msg-trust-scam-icon" aria-hidden="true">!</span>
      <div className="msg-trust-scam-body">
        <p className="msg-trust-scam-title">{t('msgTrust.scam.title')}</p>
        <p className="msg-trust-scam-text">{t('msgTrust.scam.body')}</p>
      </div>
      <div className="msg-trust-scam-actions">
        {onReport ? (
          <button type="button" className="msg-trust-btn msg-trust-btn-danger" onClick={onReport} data-track="ui.2d1fb23249.1">
            {t('msgTrust.scam.report')}
          </button>
        ) : null}
        <button type="button" className="msg-trust-btn" onClick={onDismiss} data-track="ui.2d1fb23249.2">
          {t('msgTrust.scam.dismiss')}
        </button>
      </div>
    </div>
  );
}
