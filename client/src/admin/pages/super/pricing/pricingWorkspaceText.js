// Shared admin workspace navigation only. Domain panels own their actual
// authoritative pricing contracts. No tariff or amount is defined here.
const labels = {
  en:['Pricing workspace','General','OxSteed Mail','OxSteed Hub','Marketplace','OxSteed Credit','Pilot proposals','Pilot suggestions are not active prices. Accepted quotes keep their original terms.','Loading pricing controls…'],
  es:['Espacio de precios','General','OxSteed Mail','OxSteed Hub','Mercado','OxSteed Credit','Propuestas piloto','Las propuestas piloto no son precios activos. Las cotizaciones aceptadas conservan sus condiciones originales.','Cargando controles de precios…'],
  fr:['Espace de tarification','Général','OxSteed Mail','OxSteed Hub','Marketplace','OxSteed Credit','Propositions pilotes','Les propositions pilotes ne sont pas des tarifs actifs. Les devis acceptés conservent leurs conditions initiales.','Chargement des contrôles tarifaires…'],
  ht:['Espas tarif yo','Jeneral','OxSteed Mail','OxSteed Hub','Mache','OxSteed Credit','Pwopozisyon pilòt','Pwopozisyon pilòt yo pa pri aktif. Devi ki aksepte yo kenbe kondisyon orijinal yo.','Chajman kontwòl tarif yo…'],
  ar:['مساحة التسعير','عام','OxSteed Mail','OxSteed Hub','السوق','OxSteed Credit','مقترحات تجريبية','المقترحات التجريبية ليست أسعارًا نشطة. تحتفظ عروض الأسعار المقبولة بشروطها الأصلية.','جارٍ تحميل أدوات التسعير…'],
  zh:['定价工作区','通用','OxSteed Mail','OxSteed Hub','市场','OxSteed Credit','试点建议','试点建议并非生效价格。已接受的报价保留原条款。','正在加载定价控件…'],
  ko:['가격 관리 작업공간','일반','OxSteed Mail','OxSteed Hub','마켓플레이스','OxSteed Credit','시범 제안','시범 제안은 적용 중인 가격이 아닙니다. 수락한 견적은 기존 조건을 유지합니다.','가격 관리 기능을 불러오는 중…'],
  sw:['Sehemu ya kupanga bei','Jumla','OxSteed Mail','OxSteed Hub','Soko','OxSteed Credit','Mapendekezo ya majaribio','Mapendekezo ya majaribio si bei zinazotumika. Nukuu zilizokubaliwa zinabaki na masharti yake ya awali.','Inapakia vidhibiti vya bei…'],
  pt:['Área de preços','Geral','OxSteed Mail','OxSteed Hub','Marketplace','OxSteed Credit','Propostas piloto','As propostas piloto não são preços ativos. As cotações aceites mantêm as condições originais.','A carregar controlos de preços…'],
  hi:['मूल्य निर्धारण कार्यक्षेत्र','सामान्य','OxSteed Mail','OxSteed Hub','बाज़ार','OxSteed Credit','पायलट प्रस्ताव','पायलट सुझाव सक्रिय मूल्य नहीं हैं। स्वीकृत कोटेशन की मूल शर्तें बनी रहती हैं।','मूल्य नियंत्रण लोड हो रहे हैं…'],
  vi:['Không gian quản lý giá','Chung','OxSteed Mail','OxSteed Hub','Thị trường','OxSteed Credit','Đề xuất thử nghiệm','Đề xuất thử nghiệm chưa phải giá có hiệu lực. Báo giá đã chấp nhận giữ nguyên điều khoản ban đầu.','Đang tải công cụ quản lý giá…'],
  ru:['Рабочая область тарифов','Общие','OxSteed Mail','OxSteed Hub','Маркетплейс','OxSteed Credit','Пилотные предложения','Пилотные предложения не являются действующими ценами. Принятые предложения сохраняют исходные условия.','Загрузка настроек тарифов…'],
  ja:['料金設定ワークスペース','一般','OxSteed Mail','OxSteed Hub','マーケットプレイス','OxSteed Credit','試験導入の提案','試験導入の提案は有効な料金ではありません。承諾済みの見積もりは元の条件を保持します。','料金設定を読み込み中…'],
  de:['Preisverwaltung','Allgemein','OxSteed Mail','OxSteed Hub','Marktplatz','OxSteed Credit','Pilotvorschläge','Pilotvorschläge sind keine aktiven Preise. Angenommene Angebote behalten ihre ursprünglichen Bedingungen.','Preissteuerung wird geladen…'],
  id:['Ruang kerja harga','Umum','OxSteed Mail','OxSteed Hub','Pasar','OxSteed Credit','Usulan percontohan','Usulan percontohan bukan harga aktif. Penawaran yang disetujui mempertahankan ketentuan awal.','Memuat pengaturan harga…'],
  ur:['قیمتوں کا انتظام','عمومی','OxSteed Mail','OxSteed Hub','مارکیٹ','OxSteed Credit','آزمائشی تجاویز','آزمائشی تجاویز فعال قیمتیں نہیں ہیں۔ منظور شدہ نرخ اپنی اصل شرائط برقرار رکھتے ہیں۔','قیمتوں کے کنٹرول لوڈ ہو رہے ہیں…'],
  bn:['মূল্য নির্ধারণের কর্মক্ষেত্র','সাধারণ','OxSteed Mail','OxSteed Hub','বাজার','OxSteed Credit','পাইলট প্রস্তাব','পাইলট প্রস্তাব সক্রিয় মূল্য নয়। গৃহীত কোটেশনের মূল শর্ত অপরিবর্তিত থাকে।','মূল্য নিয়ন্ত্রণ লোড হচ্ছে…'],
  it:['Area di gestione prezzi','Generale','OxSteed Mail','OxSteed Hub','Marketplace','OxSteed Credit','Proposte pilota','Le proposte pilota non sono prezzi attivi. I preventivi accettati conservano le condizioni originali.','Caricamento dei controlli prezzi…'],
  tr:['Fiyatlandırma çalışma alanı','Genel','OxSteed Mail','OxSteed Hub','Pazar yeri','OxSteed Credit','Pilot öneriler','Pilot öneriler etkin fiyatlar değildir. Kabul edilen teklifler özgün koşullarını korur.','Fiyatlandırma kontrolleri yükleniyor…'],
  th:['พื้นที่จัดการราคา','ทั่วไป','OxSteed Mail','OxSteed Hub','ตลาด','OxSteed Credit','ข้อเสนอนำร่อง','ข้อเสนอนำร่องยังไม่ใช่ราคาที่ใช้งาน ใบเสนอราคาที่ได้รับการยอมรับยังคงเงื่อนไขเดิม','กำลังโหลดการควบคุมราคา…'],
};
export const PRICING_WORKSPACE_TABS = ['general','mail','hub','marketplace','credit','pilot'];
export function pricingWorkspaceText(locale) {
  const [title,...rest] = labels[String(locale || '').toLowerCase().split('-')[0]] || labels.en;
  return { title, tabs: Object.fromEntries(PRICING_WORKSPACE_TABS.map((id,i)=>[id,rest[i]])), note:rest[6], loading:rest[7] };
}
