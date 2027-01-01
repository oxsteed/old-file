import {HubMerchantFeeAdmin} from '../../../../pages/logistics/hub/HubMerchantFees';
import {useTranslation} from 'react-i18next';

// Same merchant-scoped, versioned proposal workflow as the operational Hub.
// Both frontend/backend gate and admin permissions remain authoritative.
const unavailable={
 en:'Marketplace fee proposals are disabled. Actual fee charging remains unavailable.',
 fr:'Les propositions de frais de la place de marché sont désactivées. La facturation reste indisponible.',
 ht:'Pwopozisyon frè Marketplace dezaktive. Chaj frè reyèl toujou pa disponib.',
 es:'Las propuestas de tarifas del mercado están desactivadas. El cobro real sigue deshabilitado.',
 ar:'مقترحات رسوم السوق معطلة. تحصيل الرسوم الفعلية لا يزال غير متاح.'
};
export default function MarketplacePricingPanel(){
 const {i18n}=useTranslation(),locale=(i18n.resolvedLanguage||i18n.language||'en').split('-')[0];
 const enabled=import.meta.env.VITE_HUB_OPERATIONS==='true'&&import.meta.env.VITE_HUB_COMMERCE==='true'&&import.meta.env.VITE_HUB_TRIAL!=='true'&&import.meta.env.VITE_HUB_MERCHANT_FEE_PREVIEWS==='true';
 return enabled?<HubMerchantFeeAdmin inline/>:<p role="status">{unavailable[locale]||unavailable.en}</p>;
}
