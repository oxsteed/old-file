// Template business modes (D-2723/D-2724, 2026-12-22).
//
// Every slug in TEMPLATE_REGISTRY declares its mode explicitly; the
// standard fallback survives only for `default` and unknown slugs, so a
// new template cannot silently inherit generic behavior. A mode is
// routing depth, not marketing copy: it declares the primary intent,
// the route kind BusinessProfilePage sends that intent to (every route
// kind is completable today), and whether the primary action works
// without a service menu. Label and CTA copy resolve through
// `templateBehavior.modes.<mode>.*` i18n keys in en/es/fr/ht/ar.
//
// Deleted here: the English-only headline/description/workflow/setup/
// recommended-features lists and the never-mounted
// TemplateBehaviorPanel that rendered them. Invented setup copy on a
// public profile would violate page honesty; owner workflow depth
// lives in the Business Hub template workflow tab.

const MODES = {
  property_manager: {
    mode: 'property_manager',
    primaryIntent: 'maintenance_request',
    routeKind: 'maintenance',
    allowPrimaryWithoutServices: true,
  },
  trades_diagnostic: {
    mode: 'trades_diagnostic',
    primaryIntent: 'trades_diagnostic',
    routeKind: 'trades',
    allowPrimaryWithoutServices: true,
  },
  field_service: {
    mode: 'field_service',
    primaryIntent: 'field_service_request',
    routeKind: 'postJob',
    allowPrimaryWithoutServices: true,
  },
  appointment_business: {
    mode: 'appointment_business',
    primaryIntent: 'appointment',
    routeKind: 'book',
    allowPrimaryWithoutServices: false,
  },
  beauty_intake: {
    mode: 'beauty_intake',
    primaryIntent: 'beauty_intake',
    routeKind: 'beauty',
    allowPrimaryWithoutServices: true,
  },
  continuity_intake: {
    mode: 'continuity_intake',
    primaryIntent: 'continuity_intake',
    routeKind: 'continuity',
    allowPrimaryWithoutServices: true,
  },
  event: {
    mode: 'event',
    primaryIntent: 'event_inquiry',
    routeKind: 'postJob',
    allowPrimaryWithoutServices: true,
  },
  showroom: {
    mode: 'showroom',
    primaryIntent: 'test_drive',
    routeKind: 'book',
    allowPrimaryWithoutServices: true,
  },
  creative_intake: {
    mode: 'creative_intake',
    primaryIntent: 'creative_intake',
    routeKind: 'creative',
    allowPrimaryWithoutServices: true,
  },
  professional_intake: {
    mode: 'professional_intake',
    primaryIntent: 'professional_intake',
    routeKind: 'professional',
    allowPrimaryWithoutServices: true,
  },
  portfolio_business: {
    mode: 'portfolio_business',
    primaryIntent: 'consultation',
    routeKind: 'book',
    allowPrimaryWithoutServices: false,
  },
  tool_rental: {
    mode: 'tool_rental',
    primaryIntent: 'tool_rental',
    routeKind: 'toolRentals',
    allowPrimaryWithoutServices: true,
  },
  service_business: {
    mode: 'service_business',
    primaryIntent: 'service_booking',
    routeKind: 'book',
    allowPrimaryWithoutServices: false,
  },
};

// Route kinds BusinessProfilePage knows how to complete. The gate
// (client/scripts/templateModes.test.mjs) fails if a mode declares a
// route kind outside this set or a registry slug has no mode.
export const TEMPLATE_ROUTE_KINDS = [
  'maintenance',
  'trades',
  'beauty',
  'creative',
  'professional',
  'continuity',
  'toolRentals',
  'postJob',
  'book',
];

const MODE_BY_SLUG = {
  default: 'service_business',
  property_manager: 'property_manager',
  landlord_property: 'property_manager',
  trades_pro: 'trades_diagnostic',
  electrician: 'trades_diagnostic',
  auto_mechanic: 'trades_diagnostic',
  tech_it: 'trades_diagnostic',
  handyman: 'field_service',
  home_garden: 'field_service',
  cleaning_service: 'field_service',
  pest_control: 'field_service',
  moving_hauling: 'field_service',
  private_chef: 'appointment_business',
  beauty_style: 'beauty_intake',
  barbershop: 'beauty_intake',
  spa_skincare: 'beauty_intake',
  hair_stylist: 'beauty_intake',
  fitness_pro: 'continuity_intake',
  wellness_therapy: 'continuity_intake',
  nutrition_diet: 'continuity_intake',
  mental_health: 'continuity_intake',
  massage_therapist: 'continuity_intake',
  care_trust: 'continuity_intake',
  pet_services: 'continuity_intake',
  tutoring_education: 'continuity_intake',
  child_development: 'continuity_intake',
  dog_walker: 'continuity_intake',
  math_tutor: 'continuity_intake',
  events_entertainment: 'event',
  catering_food: 'event',
  wedding_services: 'event',
  party_entertainer: 'event',
  car_dealership: 'showroom',
  photographer: 'creative_intake',
  creative_studio: 'creative_intake',
  graphic_design: 'creative_intake',
  music_audio: 'creative_intake',
  writing_copy: 'creative_intake',
  accountant: 'professional_intake',
  consulting_coaching: 'professional_intake',
  legal_admin: 'professional_intake',
  interior_design: 'portfolio_business',
  web_app_dev: 'portfolio_business',
  tool_rental: 'tool_rental',
};

export function getTemplateBehavior(slug = 'default') {
  const mode = MODE_BY_SLUG[slug] || 'service_business';
  const behavior = MODES[mode];
  return {
    ...behavior,
    labelKey: `templateBehavior.modes.${mode}.label`,
    primaryCtaKey: `templateBehavior.modes.${mode}.primaryCta`,
  };
}

export function getTemplateMode(slug = 'default') {
  return getTemplateBehavior(slug).mode;
}

export const TEMPLATE_BEHAVIORS = MODES;
export const TEMPLATE_MODE_BY_SLUG = MODE_BY_SLUG;
