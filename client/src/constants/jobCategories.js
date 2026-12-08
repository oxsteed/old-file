// Job category taxonomy shared by the Detailed post (PostJobPage) and Quick
// post (components/quick/QuickPostFlow). Ids are stable slugs; names are
// sent as category_name.
// ─── Category taxonomy ───────────────────────────────────────────────────────
export const CATEGORIES = [
  { group: 'Electrical', options: [
    { id: 'electrical-full',      name: 'Electrical - Full Rewire',       suggested: ['license','insurance','skillLevel','backgroundCheck'], defaults: { licenseType:'oh-electrician', minCoverage:'1m', minLevel:'advanced' } },
    { id: 'electrical-repair',    name: 'Electrical - Repair / Panel',    suggested: ['license','insurance','skillLevel'],                    defaults: { licenseType:'oh-electrician', minCoverage:'1m', minLevel:'advanced' } },
    { id: 'electrical-install',   name: 'Electrical - Installation',      suggested: ['license','insurance'],                                defaults: { licenseType:'oh-electrician', minCoverage:'1m' } },
    { id: 'electrical-ev',        name: 'Electrical - EV Charger',        suggested: ['license','insurance'],                                defaults: { licenseType:'oh-electrician', minCoverage:'1m' } },
    { id: 'electrical-solar',     name: 'Electrical - Solar Panels',      suggested: ['license','insurance','skillLevel'],                    defaults: { licenseType:'oh-electrician', minCoverage:'2m', minLevel:'advanced' } },
    { id: 'electrical-generator', name: 'Electrical - Generator Install', suggested: ['license','insurance'],                                defaults: { licenseType:'oh-electrician', minCoverage:'1m' } },
  ]},
  { group: 'Plumbing', options: [
    { id: 'plumbing-general',  name: 'Plumbing - General',          suggested: ['license','insurance'], defaults: { licenseType:'oh-plumber', minCoverage:'1m' } },
    { id: 'plumbing-drain',    name: 'Plumbing - Drain / Sewer',    suggested: ['license','insurance'], defaults: { licenseType:'oh-plumber', minCoverage:'1m' } },
    { id: 'plumbing-heater',   name: 'Plumbing - Water Heater',     suggested: ['license','insurance'], defaults: { licenseType:'oh-plumber', minCoverage:'1m' } },
    { id: 'plumbing-fixture',  name: 'Plumbing - Fixture Install',  suggested: ['license','insurance'], defaults: { licenseType:'oh-plumber', minCoverage:'500k' } },
    { id: 'plumbing-remodel',  name: 'Plumbing - Bathroom Remodel', suggested: ['license','insurance','skillLevel'], defaults: { licenseType:'oh-plumber', minCoverage:'1m', minLevel:'advanced' } },
  ]},
  { group: 'HVAC', options: [
    { id: 'hvac-install',    name: 'HVAC - Full System Install', suggested: ['license','insurance','ownTools'], defaults: { licenseType:'oh-hvac', minCoverage:'1m' } },
    { id: 'hvac-repair',     name: 'HVAC - Repair / Service',    suggested: ['license','insurance'],           defaults: { licenseType:'oh-hvac', minCoverage:'1m' } },
    { id: 'hvac-duct',       name: 'HVAC - Duct Work',           suggested: ['license','insurance'],           defaults: { licenseType:'oh-hvac', minCoverage:'500k' } },
    { id: 'hvac-minisplit',  name: 'HVAC - Mini-Split Install',  suggested: ['license','insurance'],           defaults: { licenseType:'oh-hvac', minCoverage:'1m' } },
  ]},
  { group: 'Construction', options: [
    { id: 'roofing',        name: 'Roofing',                  suggested: ['insurance','skillLevel'],       defaults: { minCoverage:'1m', minLevel:'intermediate' } },
    { id: 'roofing-repair', name: 'Roofing - Repair',         suggested: ['insurance'],                    defaults: { minCoverage:'500k' } },
    { id: 'drywall',        name: 'Drywall',                  suggested: ['skillLevel'],                   defaults: { minLevel:'beginner' } },
    { id: 'framing',        name: 'Framing',                  suggested: ['skillLevel','ownTools'],        defaults: { minLevel:'intermediate' } },
    { id: 'concrete',       name: 'Concrete Work',            suggested: ['skillLevel','ownTools'],        defaults: { minLevel:'intermediate' } },
    { id: 'foundation',     name: 'Foundation / Excavation',  suggested: ['license','insurance','skillLevel'], defaults: { minCoverage:'2m', minLevel:'advanced' } },
    { id: 'masonry',        name: 'Masonry / Brickwork',      suggested: ['skillLevel'],                   defaults: { minLevel:'intermediate' } },
    { id: 'decking',        name: 'Decking / Fencing',        suggested: ['skillLevel','ownTools'],        defaults: { minLevel:'intermediate' } },
    { id: 'siding',         name: 'Siding / Exterior',        suggested: ['skillLevel'],                   defaults: { minLevel:'intermediate' } },
    { id: 'insulation',     name: 'Insulation',               suggested: ['ownTools'],                     defaults: {} },
    { id: 'windows-doors',  name: 'Windows & Doors',          suggested: ['skillLevel'],                   defaults: { minLevel:'intermediate' } },
  ]},
  { group: 'Interior Finishes', options: [
    { id: 'painting-interior', name: 'Painting - Interior',    suggested: [],                       defaults: {} },
    { id: 'painting-exterior', name: 'Painting - Exterior',    suggested: ['insurance'],            defaults: { minCoverage:'300k' } },
    { id: 'flooring-hardwood', name: 'Flooring - Hardwood',    suggested: ['skillLevel','ownTools'],defaults: { minLevel:'intermediate' } },
    { id: 'flooring-tile',     name: 'Flooring - Tile',        suggested: ['skillLevel','ownTools'],defaults: { minLevel:'intermediate' } },
    { id: 'flooring-carpet',   name: 'Flooring - Carpet',      suggested: ['skillLevel'],           defaults: { minLevel:'beginner' } },
    { id: 'carpentry-trim',    name: 'Carpentry - Trim',        suggested: ['skillLevel','ownTools'],defaults: { minLevel:'intermediate' } },
    { id: 'carpentry-cabinets',name: 'Carpentry - Cabinets',    suggested: ['skillLevel','ownTools'],defaults: { minLevel:'advanced' } },
    { id: 'carpentry-custom',  name: 'Carpentry - Custom',      suggested: ['skillLevel','ownTools'],defaults: { minLevel:'advanced' } },
    { id: 'tile-backsplash',   name: 'Tile - Backsplash',       suggested: ['skillLevel'],           defaults: { minLevel:'intermediate' } },
  ]},
  { group: 'Home Services', options: [
    { id: 'home-cleaning',    name: 'Home Cleaning',         suggested: ['backgroundCheck'], defaults: {} },
    { id: 'deep-cleaning',    name: 'Deep Cleaning / Move-Out', suggested: ['backgroundCheck'], defaults: {} },
    { id: 'handyman',         name: 'Handyman',              suggested: ['skillLevel'],      defaults: { minLevel:'intermediate' } },
    { id: 'appliance-install',name: 'Appliance Installation',suggested: ['skillLevel'],      defaults: { minLevel:'beginner' } },
    { id: 'appliance-repair', name: 'Appliance Repair',      suggested: ['skillLevel'],      defaults: { minLevel:'intermediate' } },
    { id: 'smart-home',       name: 'Smart Home / AV Setup', suggested: ['skillLevel'],      defaults: { minLevel:'intermediate' } },
  ]},
  { group: 'Lawn & Outdoor', options: [
    { id: 'lawn-mowing',       name: 'Lawn Mowing',              suggested: [],            defaults: {} },
    { id: 'landscaping',       name: 'Landscaping / Garden',     suggested: [],            defaults: {} },
    { id: 'tree-service',      name: 'Tree Service / Trimming',  suggested: ['insurance'], defaults: { minCoverage:'500k' } },
    { id: 'snow-removal',      name: 'Snow Removal',             suggested: [],            defaults: {} },
    { id: 'irrigation',        name: 'Irrigation / Sprinkler',   suggested: ['license'],   defaults: { licenseType:'other' } },
    { id: 'outdoor-lighting',  name: 'Outdoor Lighting',         suggested: ['license'],   defaults: { licenseType:'oh-electrician' } },
    { id: 'pool-service',      name: 'Pool Service / Repair',    suggested: ['license','insurance'], defaults: { licenseType:'other', minCoverage:'500k' } },
  ]},
  { group: 'Moving & Hauling', options: [
    { id: 'moving-local',  name: 'Moving - Local',          suggested: ['crewSize'],                    defaults: { minCrew:2 } },
    { id: 'moving-long',   name: 'Moving - Long Distance',  suggested: ['license','insurance','crewSize'], defaults: { licenseType:'other', minCoverage:'500k', minCrew:2 } },
    { id: 'junk-removal',  name: 'Junk Removal / Hauling',  suggested: [],                              defaults: {} },
    { id: 'furniture',     name: 'Furniture Assembly',       suggested: [],                              defaults: {} },
  ]},
  { group: 'Vehicles & Auto', options: [
    { id: 'auto-repair',    name: 'Auto Repair',        suggested: ['skillLevel'],       defaults: { minLevel:'intermediate' } },
    { id: 'auto-detailing', name: 'Auto Detailing',     suggested: [],                   defaults: {} },
    { id: 'auto-body',      name: 'Auto Body / Paint',  suggested: ['skillLevel','ownTools'], defaults: { minLevel:'advanced' } },
    { id: 'tire-change',    name: 'Tire Change',        suggested: [],                   defaults: {} },
  ]},
  { group: 'Care & Personal', options: [
    { id: 'pet-care',         name: 'Pet Care / Sitting',  suggested: ['backgroundCheck'], defaults: {} },
    { id: 'dog-walking',      name: 'Dog Walking',          suggested: ['backgroundCheck'], defaults: {} },
    { id: 'childcare',        name: 'Childcare / Babysitting', suggested: ['backgroundCheck'], defaults: {} },
    { id: 'senior-care',      name: 'Senior Care / Errands',  suggested: ['backgroundCheck'], defaults: {} },
    { id: 'personal-training',name: 'Personal Training',     suggested: ['skillLevel'],      defaults: { minLevel:'intermediate' } },
    { id: 'tutoring',         name: 'Tutoring / Teaching',   suggested: [],                  defaults: {} },
  ]},
  { group: 'Professional Services', options: [
    { id: 'tech-support',  name: 'Tech Support / IT',         suggested: ['skillLevel'], defaults: { minLevel:'intermediate' } },
    { id: 'photography',   name: 'Photography / Videography',  suggested: ['skillLevel'], defaults: { minLevel:'intermediate' } },
    { id: 'event-setup',   name: 'Event Setup / Planning',     suggested: [],             defaults: {} },
    { id: 'delivery',      name: 'Delivery & Errands',         suggested: [],             defaults: {} },
    { id: 'security',      name: 'Security / Patrol',          suggested: ['license','backgroundCheck'], defaults: { licenseType:'other' } },
  ]},
  { group: 'General', options: [
    { id: 'general-labor', name: 'General Labor',              suggested: [], defaults: {} },
    { id: 'other',         name: 'Other / Specify in Description', suggested: [], defaults: {} },
  ]},
];

// Flat lookup by id
export const CAT_BY_ID = CATEGORIES.flatMap(g => g.options).reduce((acc, o) => { acc[o.id] = o; return acc; }, {});

export const CATEGORY_NAMES = Object.fromEntries(Object.values(CAT_BY_ID).map((o) => [o.id, o.name]));

// 'electrical-full' → 'electricalFull' (postJob.categories.* i18n key).
export function categoryI18nKey(id) {
  const parts = String(id || '').split('-');
  if (parts.length === 1) return parts[0];
  return parts[0] + parts.slice(1).map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join('');
}
