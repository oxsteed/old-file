// client/src/components/profileTemplates/index.js
// Registry of all 42 profile templates

import {
  DefaultTemplate,
  TradesProTemplate,
  HandymanTemplate,
  HomeGardenTemplate,
  CleaningServiceTemplate,
  PestControlTemplate,
  MovingHaulingTemplate,
  InteriorDesignTemplate,
} from './templates/HomeTemplates.jsx';

import {
  CreativeStudioTemplate,
  GraphicDesignTemplate,
  MusicAudioTemplate,
  WritingCopyTemplate,
} from './templates/CreativeTemplates.jsx';

import {
  FitnessProTemplate,
  WellnessTherapyTemplate,
  NutritionDietTemplate,
  MentalHealthTemplate,
} from './templates/HealthTemplates.jsx';

import {
  CareTrustTemplate,
  PetServicesTemplate,
  TutoringEducationTemplate,
  ChildDevelopmentTemplate,
} from './templates/CareTemplates.jsx';

import {
  EventsEntertainmentTemplate,
  CateringFoodTemplate,
  WeddingServicesTemplate,
  BeautyStyleTemplate,
  BarbershopTemplate,
  SpaSkincareTemplate,
  TechITTemplate,
  WebAppDevTemplate,
  ConsultingCoachingTemplate,
  LegalAdminTemplate,
} from './templates/EventsBeautyTechTemplates.jsx';

import {
  ElectricianTemplate,
  PhotographerTemplate,
  MassageTherapistTemplate,
  AutoMechanicTemplate,
  DogWalkerTemplate,
  PrivateChefTemplate,
  HairStylistTemplate,
  AccountantTemplate,
  MathTutorTemplate,
  PartyEntertainerTemplate,
  CarDealershipTemplate,
} from './templates/Batch1Templates.jsx';

export { getTemplateBehavior, getTemplateMode, TEMPLATE_BEHAVIORS, TEMPLATE_MODE_BY_SLUG, TEMPLATE_ROUTE_KINDS } from './templateBehavior.js';

// Template registry
// Maps slug -> { component, meta }
// 42 templates: 30 original + 11 Batch 1 industries + 1 business-mode template

export const TEMPLATE_REGISTRY = {
  default:              { component: DefaultTemplate,            name: 'Default',               category: 'general',      is_free: true },
  property_manager:     { component: TradesProTemplate,          name: 'Property Manager',      category: 'property',     is_free: true },
  trades_pro:           { component: TradesProTemplate,          name: 'Trades Pro',            category: 'home',         is_free: true },
  handyman:             { component: HandymanTemplate,           name: 'Handyman',              category: 'home',         is_free: true },
  home_garden:          { component: HomeGardenTemplate,         name: 'Home & Garden',         category: 'home',         is_free: true },
  cleaning_service:     { component: CleaningServiceTemplate,    name: 'Cleaning Service',      category: 'home',         is_free: true },
  pest_control:         { component: PestControlTemplate,        name: 'Pest Control',          category: 'home',         is_free: true },
  moving_hauling:       { component: MovingHaulingTemplate,      name: 'Moving & Hauling',      category: 'home',         is_free: true },
  interior_design:      { component: InteriorDesignTemplate,     name: 'Interior Design',       category: 'home',         is_free: true },
  creative_studio:      { component: CreativeStudioTemplate,     name: 'Creative Studio',       category: 'creative',     is_free: true },
  graphic_design:       { component: GraphicDesignTemplate,      name: 'Graphic Design',        category: 'creative',     is_free: true },
  music_audio:          { component: MusicAudioTemplate,         name: 'Music & Audio',         category: 'creative',     is_free: true },
  writing_copy:         { component: WritingCopyTemplate,        name: 'Writing & Copy',        category: 'creative',     is_free: true },
  fitness_pro:          { component: FitnessProTemplate,         name: 'Fitness Pro',           category: 'health',       is_free: true },
  wellness_therapy:     { component: WellnessTherapyTemplate,    name: 'Wellness & Therapy',    category: 'health',       is_free: true },
  nutrition_diet:       { component: NutritionDietTemplate,      name: 'Nutrition & Diet',      category: 'health',       is_free: true },
  mental_health:        { component: MentalHealthTemplate,       name: 'Mental Health',         category: 'health',       is_free: true },
  care_trust:           { component: CareTrustTemplate,          name: 'Care & Trust',          category: 'care',         is_free: true },
  pet_services:         { component: PetServicesTemplate,        name: 'Pet Services',          category: 'care',         is_free: true },
  tutoring_education:   { component: TutoringEducationTemplate,  name: 'Tutoring & Education',  category: 'care',         is_free: true },
  child_development:    { component: ChildDevelopmentTemplate,   name: 'Child Development',     category: 'care',         is_free: true },
  events_entertainment: { component: EventsEntertainmentTemplate,name: 'Events & Entertainment',category: 'events',      is_free: true },
  catering_food:        { component: CateringFoodTemplate,       name: 'Catering & Food',       category: 'events',       is_free: true },
  wedding_services:     { component: WeddingServicesTemplate,    name: 'Wedding Services',      category: 'events',       is_free: true },
  beauty_style:         { component: BeautyStyleTemplate,        name: 'Beauty & Style',        category: 'beauty',       is_free: true },
  barbershop:           { component: BarbershopTemplate,         name: 'Barbershop',            category: 'beauty',       is_free: true },
  spa_skincare:         { component: SpaSkincareTemplate,        name: 'Spa & Skincare',        category: 'beauty',       is_free: true },
  tech_it:              { component: TechITTemplate,             name: 'Tech & IT',             category: 'tech',         is_free: true },
  web_app_dev:          { component: WebAppDevTemplate,          name: 'Web & App Dev',         category: 'tech',         is_free: true },
  consulting_coaching:  { component: ConsultingCoachingTemplate, name: 'Consulting & Coaching', category: 'tech',         is_free: true },
  legal_admin:          { component: LegalAdminTemplate,         name: 'Legal & Administrative',category: 'tech',         is_free: true },
  electrician:          { component: ElectricianTemplate,        name: 'Electrician',           category: 'trades',       is_free: true },
  photographer:         { component: PhotographerTemplate,       name: 'Photographer',          category: 'creative',     is_free: true },
  massage_therapist:    { component: MassageTherapistTemplate,   name: 'Massage Therapist',     category: 'health',       is_free: true },
  auto_mechanic:        { component: AutoMechanicTemplate,       name: 'Auto Mechanic',         category: 'trades',       is_free: true },
  dog_walker:           { component: DogWalkerTemplate,          name: 'Dog Walker',            category: 'care',         is_free: true },
  private_chef:         { component: PrivateChefTemplate,        name: 'Private Chef',          category: 'food',         is_free: true },
  hair_stylist:         { component: HairStylistTemplate,        name: 'Hair Stylist',          category: 'beauty',       is_free: true },
  accountant:           { component: AccountantTemplate,         name: 'Accountant',            category: 'professional', is_free: true },
  math_tutor:           { component: MathTutorTemplate,          name: 'Math Tutor',            category: 'education',    is_free: true },
  party_entertainer:    { component: PartyEntertainerTemplate,   name: 'Party Entertainer',     category: 'events',       is_free: true },
  car_dealership:       { component: CarDealershipTemplate,      name: 'Car Dealership',        category: 'automotive',   is_free: true },
};

export function getTemplateComponent(slug) {
  return TEMPLATE_REGISTRY[slug]?.component ?? DefaultTemplate;
}

// Honesty in the shared layer: the renderer shows only the template
// the owner chose, composed from shared pieces and owner-set data.
// No invented promise/audience/highlights shell, no sample offerings.
export function ProfileTemplateRenderer({ slug = 'default', profileData }) {
  const TemplateComponent = getTemplateComponent(slug);
  const entry = TEMPLATE_REGISTRY[slug] || TEMPLATE_REGISTRY.default;
  return (
    <TemplateComponent
      profileData={profileData}
      templateMeta={{ slug: entry === TEMPLATE_REGISTRY.default && slug !== 'default' ? 'default' : slug, name: entry.name, category: entry.category }}
    />
  );
}

export default TEMPLATE_REGISTRY;
