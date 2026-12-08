'use strict';

// GENERATED from client/src/shared/quickFields.js by
// client/scripts/syncQuickFields.mjs. Do not edit by hand.

// Quick-create text-to-fields (keyword phase). Shared by the browser and the
// server: client/src/shared/quickFields.js is the source and
// server/validation/quickFields.js is generated from it by
// client/scripts/syncQuickFields.mjs (a parity test fails when they drift).
//
// Everything here is deterministic and offline. Keyword maps carry en / fr /
// es / ht / ar synonyms so auto-fill works for every supported language, not
// only English. The self-hosted AI path (server/services/quickComposeService)
// can improve a suggestion, but it always falls back to these results.
// Derive, never relax: callers still validate against the server rules.

const QUICK_TEXT_MAX = 4000;

const ARABIC_MARKS = /[\u064B-\u065F\u0670\u0640]/g;

function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(ARABIC_MARKS, '')
    .replace(/[\u2019\u2018`]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const LATIN = /^[a-z0-9' -]+$/;

// A keyword matches at a word start (so "mow" matches "mowing", "fuite"
// matches "fuites"), or anywhere for Arabic script.
function hasKeyword(normalized, keyword) {
  const kw = normalizeText(keyword);
  if (!kw) return false;
  if (!LATIN.test(kw)) return normalized.includes(kw);
  let from = 0;
  while (from <= normalized.length) {
    const at = normalized.indexOf(kw, from);
    if (at < 0) return false;
    const before = at === 0 ? ' ' : normalized[at - 1];
    if (!/[a-z0-9]/.test(before)) return true;
    from = at + 1;
  }
  return false;
}

function scoreKeywords(normalized, keywords) {
  let score = 0;
  const matched = [];
  for (const kw of keywords) {
    if (hasKeyword(normalized, kw)) {
      // Longer, more specific phrases count more than single short words.
      score += normalizeText(kw).split(' ').length > 1 ? 3 : 2;
      matched.push(kw);
    }
  }
  return { score, matched };
}

// ── Keyword maps ─────────────────────────────────────────────────────────────
// Job categories: keys are the PostJob category ids (constants/jobCategories).
const JOB_KEYWORDS = {
  'lawn-mowing': ['mow', 'lawn', 'grass', 'yard', 'edging', 'tondre', 'pelouse', 'gazon', 'cesped', 'podar el', 'jardin delantero', 'koupe zeb', 'zeb', 'lakou', 'العشب', 'قص العشب', 'حديقة'],
  landscaping: ['landscap', 'mulch', 'garden bed', 'flower bed', 'paysag', 'paisaj', 'jaden', 'تنسيق الحدائق'],
  'tree-service': ['tree', 'stump', 'branch', 'arbre', 'souche', 'arbol', 'pye bwa', 'شجرة', 'أشجار'],
  'snow-removal': ['snow', 'shovel', 'plow', 'neige', 'deneig', 'nieve', 'palear', 'nèj', 'nej', 'ثلج', 'الثلوج'],
  irrigation: ['sprinkler', 'irrigation', 'arrosage', 'riego', 'aspersor', 'wouze', 'رشاش', 'ري'],
  'pool-service': ['pool', 'piscine', 'piscina', 'pisin', 'مسبح'],
  'outdoor-lighting': ['outdoor light', 'landscape light', 'eclairage exterieur', 'iluminacion exterior'],
  'plumbing-drain': ['drain', 'clog', 'sewer', 'bouche', 'egout', 'atasc', 'desag', 'bouche tiyo', 'انسداد', 'مجاري', 'بالوعة'],
  'plumbing-heater': ['water heater', 'hot water', 'chauffe-eau', 'eau chaude', 'calentador', 'agua caliente', 'dlo cho', 'سخان'],
  'plumbing-fixture': ['faucet', 'toilet', 'robinet', 'toilette', 'grifo', 'inodoro', 'twalet', 'robine', 'حنفية', 'مرحاض'],
  'plumbing-general': ['plumb', 'leak', 'pipe', 'sink', 'plomb', 'fuite', 'tuyau', 'evier', 'fontaner', 'plomer', 'fuga', 'tuberia', 'fregadero', 'tiyo', 'fwit', 'koule', 'سباك', 'تسرب', 'أنبوب', 'مغسلة'],
  'plumbing-remodel': ['bathroom remodel', 'renovation salle de bain', 'remodelacion de bano'],
  'electrical-ev': ['ev charger', 'electric vehicle charger', 'borne de recharge', 'cargador'],
  'electrical-solar': ['solar', 'solaire', 'panneau', 'panel solar', 'solè', 'شمسية'],
  'electrical-generator': ['generator', 'generatrice', 'generador', 'jeneratè', 'مولد'],
  'electrical-repair': ['breaker', 'outlet', 'panel', 'disjoncteur', 'prise', 'enchufe', 'tomacorriente', 'priz', 'قاطع', 'مقبس'],
  'electrical-install': ['light fixture', 'ceiling fan', 'install light', 'luminaire', 'ventilateur de plafond', 'lampara', 'ventilador de techo', 'limyè', 'إضاءة', 'مروحة سقف'],
  'electrical-full': ['rewire', 'recabl', 'recablear'],
  'hvac-repair': ['furnace', 'no heat', 'ac not', 'air conditioner', 'hvac', 'climatis', 'chauffage', 'calefaccion', 'aire acondicionado', 'chofaj', 'klimatize', 'تكييف', 'تدفئة', 'مكيف'],
  'hvac-install': ['new ac', 'install ac', 'install furnace', 'installer climatisation', 'instalar aire'],
  'hvac-duct': ['duct', 'conduit', 'ducto', 'مجاري الهواء'],
  'hvac-minisplit': ['mini split', 'mini-split', 'ductless'],
  roofing: ['roof', 'toit', 'toiture', 'techo', 'tejado', 'twati', 'سقف', 'السطح'],
  'roofing-repair': ['shingle', 'roof leak', 'fuite de toit', 'gotera'],
  drywall: ['drywall', 'sheetrock', 'placo', 'plaque de platre', 'tablaroca', 'جبس'],
  framing: ['framing', 'charpente', 'estructura de madera'],
  concrete: ['concrete', 'cement', 'beton', 'cemento', 'hormigon', 'beton', 'خرسانة', 'أسمنت'],
  foundation: ['foundation', 'fondation', 'cimiento', 'fondasyon', 'أساسات'],
  masonry: ['brick', 'masonry', 'stone wall', 'brique', 'maconnerie', 'ladrillo', 'mamposteria', 'brik', 'طوب'],
  decking: ['deck', 'terrasse en bois', 'patio de madera', 'سطح خشبي'],
  siding: ['siding', 'bardage', 'revestimiento exterior'],
  insulation: ['insulat', 'isolation', 'aislamiento', 'izolasyon', 'عزل'],
  'windows-doors': ['window', 'door', 'fenetre', 'porte', 'ventana', 'puerta', 'fenet', 'pot', 'نافذة', 'باب'],
  'painting-exterior': ['exterior paint', 'paint the house', 'peinture exterieure', 'pintura exterior', 'penti deyo'],
  'painting-interior': ['paint', 'peinture', 'peindre', 'pintar', 'pintura', 'penti', 'دهان', 'طلاء'],
  'flooring-hardwood': ['hardwood', 'parquet', 'madera dura'],
  'flooring-tile': ['tile floor', 'carrelage', 'baldosa', 'losa', 'karo', 'بلاط'],
  'flooring-carpet': ['carpet', 'moquette', 'tapis', 'alfombra', 'tapi', 'سجاد'],
  'carpentry-cabinets': ['cabinet', 'placard', 'armoire', 'gabinete', 'armario', 'خزانة'],
  'carpentry-trim': ['trim', 'baseboard', 'moulure', 'plinthe', 'zocalo', 'moldura'],
  'carpentry-custom': ['carpent', 'woodwork', 'menuis', 'charpent', 'carpinter', 'chapant', 'نجار'],
  'tile-backsplash': ['backsplash', 'credence', 'salpicadero'],
  'deep-cleaning': ['deep clean', 'move-out clean', 'move out clean', 'grand menage', 'limpieza profunda', 'netwayaj fon', 'تنظيف عميق'],
  'home-cleaning': ['clean', 'maid', 'housekeep', 'menage', 'nettoy', 'limpi', 'netwaye', 'menaj', 'تنظيف', 'نظافة'],
  'appliance-repair': ['washer', 'dryer', 'fridge', 'refrigerator', 'dishwasher', 'oven', 'lave-linge', 'secheuse', 'frigo', 'refrigerateur', 'lave-vaisselle', 'four', 'lavadora', 'secadora', 'nevera', 'refrigerador', 'lavavajillas', 'horno', 'machin a lave', 'frijidè', 'غسالة', 'ثلاجة', 'فرن', 'نشافة'],
  'appliance-install': ['install appliance', 'installer electromenager', 'instalar electrodomestico'],
  'smart-home': ['smart home', 'thermostat', 'doorbell camera', 'domotique', 'casa inteligente', 'منزل ذكي'],
  'tech-support': ['computer', 'laptop', 'wifi', 'printer', 'ordinateur', 'imprimante', 'computadora', 'impresora', 'odinatè', 'كمبيوتر', 'حاسوب', 'طابعة', 'واي فاي'],
  'moving-long': ['long distance move', 'cross country', 'demenagement longue distance', 'mudanza larga distancia'],
  'moving-local': ['move', 'moving', 'movers', 'demenag', 'mudanza', 'mudar', 'demenaje', 'نقل الأثاث', 'انتقال'],
  'junk-removal': ['junk', 'haul away', 'debris', 'trash removal', 'encombrant', 'debarras', 'basura', 'escombro', 'fatra', 'خردة', 'مخلفات'],
  furniture: ['assemble', 'ikea', 'furniture', 'meuble', 'monter', 'mueble', 'armar', 'mèb', 'أثاث', 'تركيب'],
  'auto-detailing': ['detail', 'car wash', 'lavage auto', 'lavado de auto', 'lave machin', 'غسيل السيارة'],
  'auto-body': ['dented', 'dent in', 'bumper', 'carrosserie', 'carroceria', 'abolladura', 'هيكل السيارة'],
  'tire-change': ['tire', 'flat', 'pneu', 'crevaison', 'llanta', 'neumatico', 'kawotchou', 'إطار'],
  'auto-repair': ['car', 'engine', 'brake', 'mechanic', 'voiture', 'moteur', 'frein', 'mecanic', 'coche', 'carro', 'motor', 'freno', 'machin', 'mekanik', 'سيارة', 'محرك', 'فرامل', 'ميكانيكي'],
  'dog-walking': ['walk my dog', 'dog walk', 'promener mon chien', 'pasear al perro', 'pwomennen chen', 'تمشية الكلب'],
  'pet-care': ['pet', 'dog', 'cat', 'chien', 'chat', 'perro', 'gato', 'mascota', 'chen', 'animal', 'كلب', 'قطة', 'حيوان'],
  childcare: ['babysit', 'nanny', 'childcare', 'garde d\'enfant', 'nounou', 'niñera', 'ninera', 'cuidado de ninos', 'gade timoun', 'رعاية الأطفال', 'جليسة'],
  'senior-care': ['elder', 'senior', 'caregiver', 'personne agee', 'anciano', 'adulto mayor', 'granmoun', 'كبار السن', 'مسن'],
  tutoring: ['tutor', 'homework', 'lesson', 'cours', 'soutien scolaire', 'clases', 'tutoria', 'leson', 'dekou', 'درس', 'دروس', 'معلم'],
  'personal-training': ['personal trainer', 'workout', 'fitness', 'coach sportif', 'entrenador', 'مدرب'],
  photography: ['photo', 'photograph', 'photographe', 'fotograf', 'fotograf', 'foto', 'تصوير', 'مصور'],
  'event-setup': ['party', 'event', 'wedding', 'fete', 'evenement', 'mariage', 'fiesta', 'evento', 'boda', 'fèt', 'maryaj', 'حفلة', 'مناسبة', 'زفاف'],
  delivery: ['deliver', 'pick up and drop', 'courier', 'livr', 'coursier', 'entreg', 'mensajer', 'livrezon', 'توصيل'],
  security: ['security guard', 'surveillance', 'gardien', 'guardia', 'gad', 'حارس', 'أمن'],
  'general-labor': ['help lifting', 'heavy lifting', 'labor', 'manutention', 'cargar', 'ayudante', 'travay fizik', 'عامل'],
  handyman: ['handyman', 'fix', 'repair', 'mount', 'hang', 'bricol', 'repar', 'fixer', 'arregl', 'manitas', 'ranje', 'repare', 'تصليح', 'إصلاح', 'تركيب'],
};

// Maintenance issue concepts → canonical English category (fallback list in
// MaintenanceRequestPage). Business-specific lists are matched by label.
const MAINTENANCE_KEYWORDS = {
  Plumbing: JOB_KEYWORDS['plumbing-general'].concat(JOB_KEYWORDS['plumbing-drain'], JOB_KEYWORDS['plumbing-fixture'], JOB_KEYWORDS['plumbing-heater']),
  Electrical: ['electric', 'outlet', 'breaker', 'light', 'power', 'electri', 'prise', 'courant', 'luz', 'enchufe', 'kouran', 'limyè', 'كهرباء', 'مقبس', 'ضوء'],
  Appliance: JOB_KEYWORDS['appliance-repair'],
  'Heating / Cooling': JOB_KEYWORDS['hvac-repair'].concat(['heat', 'cold', 'chaud', 'froid', 'calor', 'frio', 'cho', 'frèt', 'حرارة', 'برد']),
  'Doors / Locks': ['door', 'lock', 'key', 'porte', 'serrure', 'cle', 'puerta', 'cerradura', 'llave', 'pot', 'kle', 'باب', 'قفل', 'مفتاح'],
  'Pest concern': ['pest', 'mouse', 'mice', 'rat', 'roach', 'bug', 'ant', 'termite', 'souris', 'cafard', 'punaise', 'raton', 'cucaracha', 'chinche', 'hormiga', 'rat', 'ravet', 'foumi', 'فأر', 'صرصور', 'حشرات', 'نمل'],
  'Safety concern': ['smoke', 'gas', 'carbon monoxide', 'fire', 'alarm', 'fumee', 'incendie', 'humo', 'incendio', 'alarma', 'lafimen', 'dife', 'دخان', 'غاز', 'حريق', 'إنذار'],
  'General repair': JOB_KEYWORDS.handyman,
};

// Urgency words for maintenance (keep the existing enum).
const URGENCY_KEYWORDS = {
  emergency: ['emergency', 'flood', 'flooding', 'gas smell', 'smell gas', 'sparks', 'no heat', 'fire', 'urgence', 'inondation', 'odeur de gaz', 'emergencia', 'inundacion', 'olor a gas', 'ijans', 'inondasyon', 'طوارئ', 'فيضان', 'رائحة غاز', 'حريق'],
  urgent: ['urgent', 'asap', 'today', 'right away', 'tonight', 'aujourd\'hui', 'vite', 'urgente', 'hoy', 'pronto', 'kounye a', 'jodi a', 'ijan', 'عاجل', 'اليوم', 'فورا'],
  low: ['whenever', 'no rush', 'not urgent', 'pas presse', 'sin prisa', 'pa prese', 'غير عاجل'],
};

const WHEN_KEYWORDS = {
  asap: URGENCY_KEYWORDS.urgent.concat(URGENCY_KEYWORDS.emergency, ['now', 'immediately', 'maintenant', 'ahora', 'kounye', 'الآن']),
  this_week: ['this week', 'cette semaine', 'esta semana', 'semen sa', 'semèn sa', 'هذا الأسبوع', 'weekend', 'fin de semaine', 'week-end', 'fin de semana', 'wikenn', 'عطلة نهاية الأسبوع'],
  this_month: ['this month', 'ce mois', 'este mes', 'mwa sa', 'هذا الشهر'],
};

// Tool-rental categories (free text server-side; these are the suggested
// labels the lookup returns for most listings).
const TOOL_KEYWORDS = {
  'Power tools': ['drill', 'saw', 'sander', 'grinder', 'nail gun', 'perceuse', 'scie', 'ponceuse', 'taladro', 'sierra', 'lijadora', 'dril', 'si', 'مثقاب', 'منشار'],
  'Lawn & garden': ['mower', 'trimmer', 'leaf blower', 'tiller', 'chainsaw', 'tondeuse', 'souffleur', 'tronconneuse', 'cortacesped', 'podadora', 'soplador', 'motosierra', 'machin koupe zeb', 'جزازة', 'منفاخ'],
  Ladders: ['ladder', 'scaffold', 'echelle', 'echafaudage', 'escalera', 'andamio', 'nechèl', 'echel', 'سلم', 'سقالة'],
  'Cleaning equipment': ['pressure washer', 'carpet cleaner', 'shop vac', 'nettoyeur haute pression', 'hidrolavadora', 'aspiradora', 'غسالة ضغط'],
  'Moving equipment': ['dolly', 'hand truck', 'moving blanket', 'diable', 'carretilla', 'عربة نقل'],
  'Automotive': ['jack', 'jump starter', 'torque wrench', 'cric', 'gato hidraulico', 'رافعة'],
  'Hand tools': ['hammer', 'wrench', 'screwdriver', 'marteau', 'cle', 'tournevis', 'martillo', 'llave', 'destornillador', 'mato', 'tounvis', 'مطرقة', 'مفك'],
  'Party & events': ['tent', 'table', 'chair', 'speaker', 'tente', 'chaise', 'carpa', 'silla', 'tant', 'chèz', 'خيمة', 'كرسي'],
  'Camping & outdoor': ['kayak', 'cooler', 'camping', 'glaciere', 'nevera portatil', 'تخييم'],
};

const LOGISTICS_KEYWORDS = {
  Electronics: ['electronic', 'phone', 'laptop', 'charger', 'cable', 'electroni', 'telephone', 'telefono', 'cargador', 'telefòn', 'إلكترونيات', 'هاتف'],
  'Apparel & Clothing': ['shirt', 't-shirt', 'clothing', 'apparel', 'shoe', 'dress', 'vetement', 'chaussure', 'ropa', 'camiseta', 'zapato', 'rad', 'soulye', 'ملابس', 'أحذية'],
  'Food & Beverage': ['food', 'beverage', 'coffee', 'rice', 'snack', 'nourriture', 'boisson', 'cafe', 'riz', 'comida', 'bebida', 'arroz', 'manje', 'bwason', 'diri', 'طعام', 'مشروبات', 'قهوة', 'أرز'],
  'Building Materials': ['cement', 'lumber', 'rebar', 'tile', 'ciment', 'bois de construction', 'cemento', 'madera', 'varilla', 'siman', 'مواد بناء', 'أسمنت'],
  'Tools & Hardware': ['tool', 'hardware', 'screw', 'bolt', 'outil', 'quincaillerie', 'herramienta', 'ferreteria', 'zouti', 'أدوات'],
  'Health & Beauty': ['cosmetic', 'shampoo', 'beauty', 'skincare', 'cosmetique', 'beaute', 'cosmetico', 'belleza', 'bote', 'تجميل'],
  'Home Goods': ['furniture', 'kitchen', 'bedding', 'decor', 'meuble', 'cuisine', 'mueble', 'cocina', 'mèb', 'أثاث', 'مطبخ'],
  'Agricultural Products': ['seed', 'fertilizer', 'grain', 'semence', 'engrais', 'semilla', 'fertilizante', 'semans', 'angrè', 'بذور', 'سماد'],
  'Auto Parts': ['auto part', 'brake pad', 'tire', 'pieces auto', 'pneu', 'repuesto', 'llanta', 'pyès machin', 'قطع غيار'],
  Packaging: ['packaging', 'box', 'carton', 'bag', 'emballage', 'boite', 'sac', 'empaque', 'caja', 'bolsa', 'anbalaj', 'bwat', 'تغليف', 'صندوق'],
  Machinery: ['machine', 'machinery', 'generator', 'pump', 'machinerie', 'pompe', 'maquinaria', 'bomba', 'machin', 'آلات', 'مضخة'],
  'Medical Supplies': ['medical', 'glove', 'mask', 'syringe', 'medical', 'gant', 'masque', 'guante', 'mascarilla', 'gan', 'mas', 'مستلزمات طبية', 'قفازات'],
};

const DELIVERY_CONTENTS_KEYWORDS = {
  documents: ['document', 'paper', 'letter', 'envelope', 'papier', 'lettre', 'enveloppe', 'documento', 'carta', 'sobre', 'papye', 'lèt', 'مستند', 'ظرف', 'أوراق'],
  food: ['food', 'meal', 'cake', 'pizza', 'nourriture', 'repas', 'gateau', 'comida', 'pastel', 'manje', 'gato', 'طعام', 'كعكة', 'وجبة'],
  groceries: ['grocer', 'courses', 'epicerie', 'mercado', 'abarrotes', 'pwovizyon', 'بقالة'],
  furniture: ['couch', 'sofa', 'table', 'chair', 'dresser', 'canape', 'chaise', 'commode', 'mesa', 'silla', 'cómoda', 'kanape', 'chèz', 'أريكة', 'كرسي', 'طاولة'],
  electronics: ['tv', 'laptop', 'computer', 'monitor', 'television', 'ordinateur', 'televisor', 'computadora', 'televizyon', 'تلفاز', 'حاسوب'],
  tools: ['tool', 'drill', 'saw', 'outil', 'perceuse', 'herramienta', 'taladro', 'zouti', 'أدوات'],
  appliances: ['fridge', 'washer', 'dryer', 'microwave', 'frigo', 'lave-linge', 'micro-onde', 'nevera', 'lavadora', 'microondas', 'frijidè', 'ثلاجة', 'غسالة', 'ميكروويف'],
  plants: ['plant', 'flower', 'plante', 'fleur', 'planta', 'flor', 'plant', 'flè', 'نبات', 'زهور'],
  parcels: ['package', 'parcel', 'box', 'colis', 'paquet', 'boite', 'paquete', 'caja', 'pake', 'bwat', 'طرد', 'صندوق'],
};
const DELIVERY_FLAG_KEYWORDS = {
  fragile: ['fragile', 'glass', 'mirror', 'ceramic', 'verre', 'miroir', 'vidrio', 'espejo', 'fragil', 'vè', 'mirwa', 'هش', 'زجاج', 'مرآة'],
  perishable: ['perishable', 'frozen', 'ice cream', 'cold', 'perissable', 'congele', 'perecedero', 'congelado', 'helado', 'glase', 'سريع التلف', 'مجمد'],
};

// Consulting business-launch setup items (ids in ConsultingIntakePage).
const CONSULTING_SETUP_KEYWORDS = {
  llc_filing: ['llc', 'register my business', 'form a company', 'incorporat', 'enregistrer', 'entreprise', 'registrar', 'empresa', 'anrejistre', 'تسجيل شركة'],
  ein_registration: ['ein', 'tax id', 'numero fiscal', 'numero de impuestos', 'رقم ضريبي'],
  domain_registration: ['domain', 'domaine', 'dominio', 'domèn', 'نطاق'],
  business_email: ['business email', 'email', 'courriel', 'correo', 'imel', 'بريد'],
  business_phone: ['business phone', 'phone line', 'ligne telephonique', 'linea telefonica', 'هاتف'],
  logo_branding: ['logo', 'brand', 'marque', 'marca', 'mak', 'شعار', 'علامة'],
  website_build: ['website', 'site web', 'site internet', 'sitio web', 'pagina web', 'sit wèb', 'موقع'],
  google_business: ['google', 'maps', 'جوجل'],
  social_media: ['instagram', 'facebook', 'tiktok', 'social media', 'reseaux sociaux', 'redes sociales', 'rezo sosyal', 'وسائل التواصل'],
  payment_processor: ['payment', 'card', 'paiement', 'carte', 'pago', 'tarjeta', 'peman', 'kat', 'دفع', 'بطاقة'],
  scheduling_system: ['booking', 'schedul', 'appointment', 'rendez-vous', 'reservation', 'cita', 'randevou', 'حجز', 'مواعيد'],
  invoice_templates: ['invoice', 'facture', 'factura', 'fakti', 'فاتورة'],
  bookkeeping_system: ['bookkeep', 'accounting', 'comptab', 'contabil', 'kontabilite', 'محاسبة'],
  business_strategy: ['strategy', 'plan', 'strategie', 'estrategia', 'estrateji', 'استراتيجية'],
  service_package_design: ['pricing', 'packages', 'prix', 'tarif', 'precio', 'pri', 'تسعير'],
};

// Helper profile: service words → job category ids (used for "Describe what
// you do" and Find-Help seed text).
const HELPER_SKILL_KEYWORDS = JOB_KEYWORDS;

// Planned-needs categories (PlannedNeedsPage): car_care, personal_care,
// home (default other).
const PLANNED_NEED_KEYWORDS = {
  car_care: JOB_KEYWORDS['auto-repair'].concat(JOB_KEYWORDS['tire-change'], JOB_KEYWORDS['auto-detailing'], ['oil change', 'vidange', 'cambio de aceite', 'chanje lwil', 'تغيير الزيت', 'inspection']),
  personal_care: ['dentist', 'doctor', 'haircut', 'checkup', 'therapy', 'eye exam', 'dentiste', 'medecin', 'coiffeur', 'dentista', 'medico', 'peluquer', 'dantis', 'dokte', 'kwafè', 'طبيب', 'أسنان', 'حلاق'],
};

// ── Generic matching ─────────────────────────────────────────────────────────
function matchConcept(text, map, { fallback = null } = {}) {
  const normalized = normalizeText(text);
  let best = null;
  for (const [key, keywords] of Object.entries(map)) {
    const { score, matched } = scoreKeywords(normalized, keywords);
    if (score > 0 && (!best || score > best.score)) best = { value: key, score, matched };
  }
  if (!best) return { value: fallback, confidence: 0, matched: [] };
  return { value: best.value, confidence: Math.min(1, best.score / 6), matched: best.matched };
}

function matchAllConcepts(text, map, { min = 1 } = {}) {
  const normalized = normalizeText(text);
  return Object.entries(map)
    .map(([key, keywords]) => ({ key, ...scoreKeywords(normalized, keywords) }))
    .filter((row) => row.score >= min)
    .sort((a, b) => b.score - a.score)
    .map((row) => row.key);
}

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'for', 'to', 'of', 'in', 'on', 'my', 'i', 'need', 'with', 'le', 'la', 'les', 'de', 'des', 'du', 'et', 'un', 'une', 'pour', 'el', 'los', 'las', 'y', 'en', 'para', 'con', 'mwen', 'yon', 'pou', 'ak', 'nan']);

function tokens(text) {
  return normalizeText(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w));
}

// Rank free-form options (Direct catalog services, business-configured issue
// types) by word overlap with the text plus concept keywords when an option
// label names a known concept. Returns options sorted best-first with score.
function rankOptions(text, options, { conceptMap = null, limit = 5 } = {}) {
  const normalized = normalizeText(text);
  const words = new Set(tokens(text));
  const concept = conceptMap ? matchConcept(text, conceptMap).value : null;
  return (options || [])
    .map((option) => {
      const label = `${option.label || ''} ${option.keywords || ''}`;
      const optionWords = tokens(label);
      let score = 0;
      for (const w of optionWords) {
        if (words.has(w)) score += 2;
        else if ([...words].some((tw) => tw.length > 3 && (tw.startsWith(w.slice(0, 4)) || w.startsWith(tw.slice(0, 4))))) score += 1;
      }
      if (concept && conceptMap) {
        const conceptWords = conceptMap[concept] || [];
        if (normalizeText(option.label) === normalizeText(concept) || conceptWords.some((kw) => hasKeyword(normalizeText(label), kw))) score += 3;
      }
      if (option.label && normalized.includes(normalizeText(option.label))) score += 4;
      return { option, score };
    })
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

// ── Title / summary ─────────────────────────────────────────────────────────
const FILLER = [
  /^(hi|hello|hey|bonjour|salut|hola|bonjou|alo)[,!. ]+/i,
  /^(i'?m looking for|looking for|i need|i want|i would like|we need|need|can someone|could someone|someone to|please)\s+/i,
  /^(someone|somebody|a person|a pro|help)\s+(to\s+)?/i,
  /^(je cherche|j'ai besoin d'?|il me faut|nous cherchons|besoin d'?|quelqu'un pour)\s*/i,
  /^(necesito|busco|quiero|alguien para|me gustaria)\s+/i,
  /^(mwen bezwen|mwen vle|m bezwen|mwen ap chache|yon moun pou)\s+/i,
  /^(أحتاج|احتاج|أريد|اريد|ابحث عن|أبحث عن)\s*/,
];

function firstSentence(text) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const match = clean.match(/^(.+?[.!?؟])(\s|$)/u);
  return (match ? match[1] : clean).replace(/[.!?؟]+$/u, '').trim();
}

function capitalize(value) {
  return value ? value.charAt(0).toLocaleUpperCase() + value.slice(1) : value;
}

// Title = first sentence without filler, capitalized, trimmed to a word
// boundary. Shorter than `min` falls back to `fallback` (e.g. "{category}
// request"); the caller always lets the user edit it.
function deriveTitle(text, { min = 10, max = 255, fallback = '' } = {}) {
  let title = firstSentence(text);
  for (const pattern of FILLER) title = title.replace(pattern, '');
  title = title.replace(/^[,;:\-\s]+/, '').trim();
  if (title.length > max) {
    const cut = title.slice(0, max - 1);
    title = `${cut.slice(0, Math.max(cut.lastIndexOf(' '), Math.floor(max * 0.6)))}…`;
  }
  title = capitalize(title);
  if (title.length < min) return fallback && fallback.length >= min ? fallback : (fallback || title);
  return title;
}

// ── Numbers, money, dates ───────────────────────────────────────────────────
function parseMoney(text) {
  const raw = String(text || '');
  const match = raw.match(/(?:[$€£]|usd|us\$|eur|htg)\s?(\d{1,3}(?:[,\s]\d{3})*(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i)
    || raw.match(/(\d{1,3}(?:[,\s]\d{3})*(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s?(?:[$€£]|dollars?|dolar(?:es)?|dola|usd|eur|euros?|دولار)/i);
  if (!match) return null;
  let digits = match[1].replace(/\s/g, '');
  if (/,\d{1,2}$/.test(digits) && !/\./.test(digits)) digits = digits.replace(',', '.');
  digits = digits.replace(/,/g, '');
  const value = Number(digits);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) / 100 : null;
}

function parseQuantity(text) {
  const match = normalizeText(text).match(/(\d[\d,.]*)\s*(units?|pieces?|pcs|pairs?|sets?|boxes|box|cartons?|pallets?|kg|kilos?|liters?|litres?|l\b|meters?|metres?|m\b|unites?|paires?|cajas?|pares?|palets?)/);
  if (!match) {
    // Fallback: a bare count before a noun ("500 cotton t-shirts"), never a
    // price ("$4") or a size ("4 each" stays unit-less).
    const bare = normalizeText(text).match(/(?:^|[^$€£\d.,])(\d[\d,]*)\s+(?!each|chacun|cada|chak|dollars?|usd|\$)[a-z\u0600-\u06ff]/);
    if (!bare) return null;
    const count = Number(bare[1].replace(/,/g, ''));
    return Number.isInteger(count) && count > 1 ? { quantity: count, unit: 'unit' } : null;
  }
  const quantity = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  const word = match[2];
  const unit = /pair|paire|par/.test(word) ? 'pair'
    : /set/.test(word) ? 'set'
    : /box|caja/.test(word) ? 'box'
    : /carton/.test(word) ? 'carton'
    : /pallet|palet/.test(word) ? 'pallet'
    : /kg|kilo/.test(word) ? 'kg'
    : /^l\b|liter|litre/.test(word) ? 'liter'
    : /^m\b|meter|metre/.test(word) ? 'meter'
    : 'unit';
  return { quantity, unit };
}

const MONTHS = [
  ['january', 'jan', 'janvier', 'enero', 'janvye', 'يناير'],
  ['february', 'feb', 'fevrier', 'febrero', 'fevriye', 'فبراير'],
  ['march', 'mar', 'mars', 'marzo', 'mas', 'مارس'],
  ['april', 'apr', 'avril', 'abril', 'avril', 'أبريل'],
  ['may', 'mai', 'mayo', 'me', 'مايو'],
  ['june', 'jun', 'juin', 'junio', 'jen', 'يونيو'],
  ['july', 'jul', 'juillet', 'julio', 'jiyè', 'jiye', 'يوليو'],
  ['august', 'aug', 'aout', 'agosto', 'out', 'أغسطس'],
  ['september', 'sep', 'sept', 'septembre', 'septiembre', 'septanm', 'سبتمبر'],
  ['october', 'oct', 'octobre', 'octubre', 'oktob', 'أكتوبر'],
  ['november', 'nov', 'novembre', 'noviembre', 'novanm', 'نوفمبر'],
  ['december', 'dec', 'decembre', 'diciembre', 'desanm', 'ديسمبر'],
];

function isoDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Due date from free text: ISO dates, m/d, "tomorrow", "next week", or a
// month name (first of that month, rolled to next year when already past).
function parseDueDate(text, now = new Date()) {
  const raw = String(text || '');
  const n = normalizeText(raw);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const iso = raw.match(/\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) {
    const date = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
    if (!Number.isNaN(date.getTime())) return isoDate(date);
  }
  const slash = raw.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (slash) {
    const year = slash[3] ? Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : today.getFullYear();
    let date = new Date(year, Number(slash[1]) - 1, Number(slash[2]));
    if (!slash[3] && date < today) date = new Date(year + 1, Number(slash[1]) - 1, Number(slash[2]));
    if (!Number.isNaN(date.getTime())) return isoDate(date);
  }
  if (['tomorrow', 'demain', 'manana', 'demen', 'غدا'].some((w) => hasKeyword(n, w))) {
    return isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  }
  if (['next week', 'semaine prochaine', 'proxima semana', 'semen pwochen', 'الأسبوع القادم'].some((w) => hasKeyword(n, w))) {
    return isoDate(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7));
  }
  if (['next month', 'mois prochain', 'proximo mes', 'mwa pwochen', 'الشهر القادم'].some((w) => hasKeyword(n, w))) {
    return isoDate(new Date(today.getFullYear(), today.getMonth() + 1, 1));
  }
  for (let index = 0; index < MONTHS.length; index += 1) {
    // Short tokens like "mar", "me", "out", "may" are only trusted after
    // "in/en/an/في" so ordinary words don't read as months.
    const found = MONTHS[index].some((name) => {
      const ambiguous = name.length <= 3 || name === 'may';
      if (!ambiguous) return hasKeyword(n, name);
      return ['in ', 'en ', 'an ', 'in early ', 'by ', 'في '].some((prefix) => n.includes(`${prefix}${name}`)) && hasKeyword(n, name);
    });
    if (found) {
      const dayMatch = n.match(new RegExp(`(?:^|\\s)(\\d{1,2})(?:st|nd|rd|th|er)?\\s+(?:${MONTHS[index].map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`))
        || n.match(new RegExp(`(?:${MONTHS[index].map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`));
      const day = dayMatch ? Math.min(28, Math.max(1, Number(dayMatch[1]))) : 1;
      let date = new Date(today.getFullYear(), index, day);
      if (date < today) date = new Date(today.getFullYear() + 1, index, day);
      return isoDate(date);
    }
  }
  return null;
}

function parseWhen(text) {
  const { value } = matchConcept(text, WHEN_KEYWORDS);
  return value;
}

function parseUrgency(text, { fallback = 'normal' } = {}) {
  const normalized = normalizeText(text);
  for (const level of ['emergency', 'urgent', 'low']) {
    if (URGENCY_KEYWORDS[level].some((kw) => hasKeyword(normalized, kw))) return level;
  }
  return fallback;
}

function detectFlags(text, map) {
  const normalized = normalizeText(text);
  return Object.fromEntries(Object.entries(map).map(([flag, keywords]) => [flag, keywords.some((kw) => hasKeyword(normalized, kw))]));
}

// ── Menu / receipt text ─────────────────────────────────────────────────────
const PRICE_AT_END = /^(.*?)[\s.·…\-–—:]*\$?\s?(\d{1,4}(?:[.,]\d{1,2})?)\s?(?:\$|usd|€|eur)?$/i;

// Parse pasted menu text. A line ending in a price is an item; a line with
// no price and no lowercase-only sentence becomes the current section. An
// indented or following line without a price right after an item becomes its
// description. Returns at most `limit` items; every item needs owner review.
function parseMenuText(text, { limit = 300 } = {}) {
  const items = [];
  let section = '';
  let last = null;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.replace(/\t/g, ' ').trim();
    if (!line) { last = null; continue; }
    const priced = line.match(PRICE_AT_END);
    if (priced && priced[1].trim().length >= 2) {
      const price = Number(priced[2].replace(',', '.'));
      const name = priced[1].replace(/[\s.·…\-–—:]+$/, '').trim().slice(0, 120);
      if (name && Number.isFinite(price)) {
        last = { name, price, category: section, description: '' };
        items.push(last);
        if (items.length >= limit) break;
        continue;
      }
    }
    if (last && (/^\s/.test(rawLine) || /^[a-z(]/.test(line))) {
      last.description = `${last.description ? `${last.description} ` : ''}${line}`.slice(0, 500);
      continue;
    }
    if (line.length <= 60) { section = line.replace(/[:\-–—]+$/, '').trim(); last = null; }
  }
  return items;
}

function parseReceiptText(text) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const vendor = (lines.find((l) => /[a-z]/i.test(l) && !/\d{2,}/.test(l)) || '').slice(0, 120);
  let amount = null;
  for (const line of lines) {
    if (/(total|montant|importe|monto|tòtal|المجموع|الإجمالي)/i.test(line) && !/sub\s?-?total|sous-total/i.test(line)) {
      const m = line.match(/(\d{1,5}(?:[.,]\d{2}))/g);
      if (m) amount = Number(m[m.length - 1].replace(',', '.'));
    }
  }
  if (amount === null) {
    const all = lines.flatMap((l) => l.match(/\d{1,5}[.,]\d{2}/g) || []).map((v) => Number(v.replace(',', '.')));
    if (all.length) amount = Math.max(...all);
  }
  return { vendor, amount, date: parseDueDate(lines.join(' '), new Date(2000, 0, 1)) };
}

// ── Per-domain derivation ───────────────────────────────────────────────────
// Returns only fields it can derive. `options` carries runtime choices
// (catalog services, business issue types, category names).
function deriveQuickFields(domain, text, options = {}) {
  const value = String(text || '').slice(0, QUICK_TEXT_MAX);
  switch (domain) {
    case 'job': {
      const category = matchConcept(value, JOB_KEYWORDS, { fallback: 'other' });
      const categoryName = (options.categoryNames || {})[category.value] || category.value;
      return {
        category: category.value,
        categoryConfidence: category.confidence,
        title: deriveTitle(value, { min: 10, max: 255, fallback: `${categoryName} request` }),
        urgency: parseWhen(value) === 'asap' ? 'asap' : null,
        budget: parseMoney(value),
        description: value.trim(),
      };
    }
    case 'maintenance': {
      const concept = matchConcept(value, MAINTENANCE_KEYWORDS, { fallback: 'General repair' });
      const ranked = options.issueCategories?.length
        ? rankOptions(value, options.issueCategories.map((label, index) => ({ label, value: label, index, keywords: (MAINTENANCE_KEYWORDS[options.canonical?.[index]] || []).join(' ') })), { conceptMap: MAINTENANCE_KEYWORDS, limit: 1 })
        : [];
      return {
        issue_category: ranked[0]?.option.value || concept.value,
        categoryConfidence: ranked[0] ? Math.min(1, ranked[0].score / 6) : concept.confidence,
        title: deriveTitle(value, { min: 6, max: 160, fallback: `${concept.value} issue` }),
        urgency: parseUrgency(value),
        description: value.trim(),
      };
    }
    case 'intake': {
      const summary = deriveTitle(value, { min: 3, max: options.summaryMax || 160, fallback: firstSentence(value).slice(0, 160) });
      return { summary, details: value.trim(), title: deriveTitle(value, { min: 6, max: 160, fallback: summary }), urgency: parseUrgency(value) };
    }
    case 'direct': {
      const ranked = rankOptions(value, (options.services || []).map((s) => ({ label: s.name, value: String(s.id), keywords: `${s.categoryName || ''} ${s.description || ''}` })), { conceptMap: JOB_KEYWORDS, limit: 3 });
      return { serviceIds: ranked.filter((row) => row.score >= 3).map((row) => row.option.value), details: value.trim(), urgency: parseUrgency(value, { fallback: null }), budget: parseMoney(value) };
    }
    case 'delivery': {
      const contents = matchConcept(value, DELIVERY_CONTENTS_KEYWORDS, { fallback: 'general' }).value;
      const flags = detectFlags(value, DELIVERY_FLAG_KEYWORDS);
      const packageType = ['furniture', 'appliances'].includes(contents) ? 'large'
        : ['electronics', 'tools', 'groceries'].includes(contents) ? 'medium' : 'small';
      return { itemDescription: value.trim().slice(0, 500), contentsCategory: contents, packageType, fragile: flags.fragile, perishable: flags.perishable };
    }
    case 'tool': {
      const category = matchConcept(value, TOOL_KEYWORDS, { fallback: '' }).value;
      return { category, name: deriveTitle(value, { min: 2, max: 200, fallback: value.trim().slice(0, 200) }), daily_rate: parseMoney(value) };
    }
    case 'logistics': {
      const category = matchConcept(value, LOGISTICS_KEYWORDS, { fallback: 'Other' }).value;
      const qty = parseQuantity(value);
      return {
        title: deriveTitle(value, { min: 5, max: 200, fallback: `${category} sourcing` }),
        category,
        description: value.trim(),
        target_qty: qty ? String(qty.quantity) : '',
        target_unit: qty ? qty.unit : 'unit',
        target_price_usd: parseMoney(value) ?? '',
        deadline: parseDueDate(value) || '',
      };
    }
    case 'consulting': {
      const skill = rankOptions(value, (options.skills || []).map((s) => ({ label: s, value: s })), { conceptMap: JOB_KEYWORDS, limit: 1 })[0]?.option.value || '';
      const setupItems = matchAllConcepts(value, CONSULTING_SETUP_KEYWORDS);
      const pkg = setupItems.length >= 8 ? 'launch' : setupItems.length >= 4 ? 'foundation' : 'initial';
      return { skill_description: skill, setup_items_selected: setupItems, suggested_package: pkg };
    }
    case 'helperProfile': {
      const categories = matchAllConcepts(value, JOB_KEYWORDS).slice(0, 6);
      const headline = deriveTitle(value, { min: 8, max: 120, fallback: firstSentence(value).slice(0, 120) });
      return { categories, profile_headline: headline, bio_long: value.trim().slice(0, 1500) };
    }
    case 'plannedNeed': {
      const category = matchConcept(value, PLANNED_NEED_KEYWORDS, { fallback: 'other' }).value;
      const title = deriveTitle(value.replace(/[,;]?\s*(?:[$€£]\s?\d[\d.,]*|\d[\d.,]*\s?(?:dollars?|\$))/gi, ''), { min: 2, max: 160, fallback: value.trim().slice(0, 160) })
        .replace(/\s+(in|by|on|en|an|para|pou|في)\s*$/i, '');
      return { title, due_date: parseDueDate(value) || '', estimated_cost: parseMoney(value) ?? '', category };
    }
    case 'menu':
      return { items: parseMenuText(value, options) };
    case 'receipt':
      return parseReceiptText(value);
    default:
      return {};
  }
}

const QUICK_DOMAINS = ['job', 'maintenance', 'intake', 'direct', 'delivery', 'tool', 'logistics', 'consulting', 'helperProfile', 'plannedNeed', 'menu', 'receipt'];

module.exports = {
  QUICK_TEXT_MAX,
  normalizeText,
  hasKeyword,
  JOB_KEYWORDS,
  MAINTENANCE_KEYWORDS,
  URGENCY_KEYWORDS,
  WHEN_KEYWORDS,
  TOOL_KEYWORDS,
  LOGISTICS_KEYWORDS,
  DELIVERY_CONTENTS_KEYWORDS,
  DELIVERY_FLAG_KEYWORDS,
  CONSULTING_SETUP_KEYWORDS,
  HELPER_SKILL_KEYWORDS,
  PLANNED_NEED_KEYWORDS,
  matchConcept,
  matchAllConcepts,
  rankOptions,
  firstSentence,
  deriveTitle,
  parseMoney,
  parseQuantity,
  parseDueDate,
  parseWhen,
  parseUrgency,
  detectFlags,
  parseMenuText,
  parseReceiptText,
  deriveQuickFields,
  QUICK_DOMAINS,
};
