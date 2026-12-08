import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import QuickCompose from './QuickCompose';
import useProfilePrefill, { rememberLastSubmission } from '../../hooks/useProfilePrefill';

// Quick create Q2 (maintenance) and Q3 (service-intake family). One text box
// (plus photos where the detailed form takes them) → review card. Every
// server/client rule of the detailed form still applies: the page's own
// handleSubmit runs with the mapped values, so title/description minimums,
// required acknowledgements and template slugs are unchanged.

const MAINTENANCE_CANONICAL = ['Plumbing', 'Electrical', 'Appliance', 'Heating / Cooling', 'Doors / Locks', 'Pest concern', 'Safety concern', 'General repair'];
const PHOTO_CONFIG = { max: 5, maxBytes: 10 * 1024 * 1024, accept: 'image/jpeg,image/png,image/webp,image/gif' };

function contactFields(t, prefix, { name = true, email = true, phone = true } = {}) {
  const out = [];
  if (name) out.push({ name: 'contact_name', label: t(`${prefix}.form.contactName.label`), autoComplete: 'name', maxLength: 160 });
  if (email) out.push({ name: 'contact_email', label: t(`${prefix}.form.contactEmail.label`), type: 'email', autoComplete: 'email', maxLength: 200 });
  if (phone) out.push({ name: 'contact_phone', label: t(`${prefix}.form.contactPhone.label`), type: 'tel', autoComplete: 'tel', maxLength: 40 });
  return out;
}

function buildConfig(kind, t, { issueOptions = [] }) {
  const urgencyChip = (labelKey) => ({
    name: 'urgency',
    label: t(labelKey),
    options: ['emergency', 'urgent', 'normal'].map((value) => ({ value, label: t(`quickIntake.urgency.${value}`) })),
  });
  switch (kind) {
    case 'maintenance':
    case 'trades': {
      const isTrades = kind === 'trades';
      const categoryName = isTrades ? 'issue_type' : 'issue_category';
      return {
        domain: 'maintenance',
        label: t(isTrades ? 'quickIntake.tradesLabel' : 'quickIntake.maintenanceLabel'),
        placeholder: t(isTrades ? 'quickIntake.tradesPlaceholder' : 'quickIntake.maintenancePlaceholder'),
        minLength: 20,
        photos: PHOTO_CONFIG,
        chips: [urgencyChip(isTrades ? 'tradesRequest.fields.urgency' : 'maintenanceRequestPage.fields.urgency')],
        composeFields: [
          { name: 'contact_phone', label: t(isTrades ? 'tradesRequest.fields.site.bestPhone' : 'maintenanceRequestPage.fields.contactPhone'), type: 'tel', autoComplete: 'tel', maxLength: 40 },
          isTrades
            ? { name: 'service_address', label: t('tradesRequest.fields.site.serviceAddressGeneric'), autoComplete: 'street-address', maxLength: 300 }
            : { name: 'unit_label', label: t('maintenanceRequestPage.fields.unitLabel'), maxLength: 80 },
        ],
        suggestOptions: isTrades ? {} : { issueCategories: issueOptions.map((o) => o.value), canonical: MAINTENANCE_CANONICAL, allowed: issueOptions.map((o) => o.value) },
        derive: (fields, { values }) => {
          const out = { title: fields.title };
          if (!isTrades && fields.issue_category && issueOptions.some((o) => o.value === fields.issue_category)) out.issue_category = fields.issue_category;
          if (fields.urgency && fields.urgency !== 'normal' && values.urgency === 'normal') out.urgency = fields.urgency;
          return out;
        },
        review: {
          title: { name: 'title', label: t(isTrades ? 'tradesRequest.fields.shortTitle' : 'maintenanceRequestPage.fields.shortTitle'), minLength: 6, maxLength: 160, minMessage: t(isTrades ? 'tradesRequest.toast.titleTooShort' : 'maintenanceRequestPage.validation.titleMinLength') },
          chips: [
            { name: categoryName, label: t(isTrades ? 'tradesRequest.fields.issueType' : 'maintenanceRequestPage.fields.issueCategory'), type: 'select', options: issueOptions, required: true },
            { ...urgencyChip(isTrades ? 'tradesRequest.fields.urgency' : 'maintenanceRequestPage.fields.urgency'), type: 'select' },
          ],
          submitLabel: t('quickIntake.sendRequest'),
        },
      };
    }
    case 'beauty':
      return {
        domain: 'intake',
        label: t('beautyIntakePage.form.desiredService.label'),
        placeholder: t('beautyIntakePage.form.desiredService.placeholderDefault'),
        minLength: 3,
        photos: PHOTO_CONFIG,
        derive: (fields) => ({ desired_service: fields.summary }),
        review: {
          title: { name: 'desired_service', label: t('beautyIntakePage.form.desiredService.label'), minLength: 3, maxLength: 160, minMessage: t('beautyIntakePage.errors.missingService') },
          fields: contactFields(t, 'beautyIntakePage'),
          acknowledgements: [
            { name: 'prep_acknowledged', label: t('beautyIntakePage.form.acknowledgement.prep') },
            { name: 'no_show_acknowledged', label: t('beautyIntakePage.form.acknowledgement.noShow') },
          ],
          submitLabel: t('beautyIntakePage.form.actions.submit'),
        },
      };
    case 'creative':
      return {
        domain: 'intake',
        label: t('creativeIntakePage.form.projectType.label'),
        placeholder: t('creativeIntakePage.form.projectType.placeholderDefault'),
        minLength: 3,
        photos: PHOTO_CONFIG,
        derive: (fields) => ({ project_type: fields.summary }),
        review: {
          title: { name: 'project_type', label: t('creativeIntakePage.form.projectType.label'), minLength: 3, maxLength: 160, minMessage: t('creativeIntakePage.errors.missingProjectType') },
          fields: contactFields(t, 'creativeIntakePage'),
          submitLabel: t('creativeIntakePage.form.actions.submit'),
        },
      };
    case 'professional':
      return {
        domain: 'intake',
        label: t('professionalIntakePage.form.serviceNeed.label'),
        placeholder: t('professionalIntakePage.form.serviceNeed.placeholder.default'),
        minLength: 3,
        derive: (fields) => ({ service_need: fields.summary }),
        review: {
          title: { name: 'service_need', label: t('professionalIntakePage.form.serviceNeed.label'), minLength: 3, maxLength: 160, minMessage: t('professionalIntakePage.errors.missingServiceNeed') },
          fields: contactFields(t, 'professionalIntakePage'),
          submitLabel: t('professionalIntakePage.form.actions.submit'),
        },
      };
    case 'continuity':
      return {
        domain: 'intake',
        label: t('continuityIntakePage.form.primaryGoal.label'),
        placeholder: t('continuityIntakePage.form.primaryGoal.placeholderDefault'),
        minLength: 3,
        derive: (fields) => ({ primary_goal: fields.summary }),
        review: {
          title: { name: 'primary_goal', label: t('continuityIntakePage.form.primaryGoal.label'), minLength: 3, maxLength: 160, minMessage: t('continuityIntakePage.errors.missingGoal') },
          fields: contactFields(t, 'continuityIntakePage'),
          acknowledgements: [
            { name: 'guardian_acknowledged', label: t('continuityIntakePage.form.acknowledgement.guardian'), required: false },
            { name: 'policy_acknowledged', label: t('continuityIntakePage.form.acknowledgement.policy') },
            { name: 'safety_acknowledged', label: t('continuityIntakePage.form.acknowledgement.safety'), required: false },
          ],
          submitLabel: t('continuityIntakePage.form.actions.submit'),
        },
      };
    default:
      return null;
  }
}

// Map the quick values (text + review fields) onto the detailed form's shape.
export function quickIntakeToForm(kind, form, values, photos) {
  const text = String(values.text || '').trim();
  const pick = (keys) => Object.fromEntries(keys.filter((k) => values[k] !== undefined).map((k) => [k, values[k]]));
  const contacts = pick(['contact_name', 'contact_email', 'contact_phone']);
  switch (kind) {
    case 'maintenance':
      return { ...form, ...pick(['title', 'issue_category', 'urgency', 'contact_phone', 'unit_label']), description: text, photos: photos?.length ? photos : form.photos };
    case 'trades':
      return { ...form, ...pick(['title', 'issue_type', 'urgency', 'contact_phone', 'service_address']), description: text, photos: photos?.length ? photos : form.photos };
    case 'beauty':
      return { ...form, ...contacts, ...pick(['desired_service', 'prep_acknowledged', 'no_show_acknowledged']), desired_look: text, photos: photos?.length ? photos : form.photos };
    case 'creative':
      return { ...form, ...contacts, project_type: values.project_type ?? form.project_type, project_goal: text, photos: photos?.length ? photos : form.photos };
    case 'professional':
      return { ...form, ...contacts, service_need: values.service_need ?? form.service_need, business_context: text };
    case 'continuity':
      return { ...form, ...contacts, ...pick(['primary_goal', 'guardian_acknowledged', 'policy_acknowledged', 'safety_acknowledged']), support_context: text };
    default:
      return form;
  }
}

/**
 * @param {object} props
 * @param {'maintenance'|'trades'|'beauty'|'creative'|'professional'|'continuity'} props.kind
 * @param {object} props.form            current detailed form state (defaults)
 * @param {(next: object) => Promise<boolean|void>} props.onSubmit  runs the page's own submit
 * @param {(next: object) => void} props.onSwitchDetailed
 * @param {{value: string, label: string}[]} [props.issueOptions]
 * @param {string} [props.businessId]
 */
export default function QuickIntakeForm({ kind, form, onSubmit, onSwitchDetailed, issueOptions = [], businessId = '' }) {
  const { t } = useTranslation();
  const prefill = useProfilePrefill(`intake.${kind}`);
  const config = useMemo(() => buildConfig(kind, t, { issueOptions }), [kind, t, issueOptions]);
  const lastValues = prefill.last?.values || {};
  const initialValues = useMemo(() => ({
    ...form,
    contact_name: form.contact_name || prefill.name,
    contact_email: form.contact_email || prefill.email,
    contact_phone: form.contact_phone || prefill.phone || lastValues.contact_phone || '',
    // Repeat-last: a tenant's unit / a trades service address rarely change.
    unit_label: form.unit_label || (lastValues.businessId === businessId ? lastValues.unit_label : '') || '',
    service_address: form.service_address || (lastValues.businessId === businessId ? lastValues.service_address : '') || '',
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [prefill.ready, prefill.userId]);
  if (!config || !prefill.ready) return null;

  return (
    <QuickCompose
      key={`${kind}-${prefill.userId || 'guest'}`}
      config={config}
      initialValues={initialValues}
      onSwitchDetailed={(values, photos) => onSwitchDetailed(quickIntakeToForm(kind, form, values, photos))}
      onSubmit={async (values, photos) => {
        const ok = await onSubmit(quickIntakeToForm(kind, form, values, photos));
        if (ok === true) {
          rememberLastSubmission(prefill.userId, `intake.${kind}`, {
            businessId,
            contact_phone: values.contact_phone || '',
            unit_label: values.unit_label || '',
            service_address: values.service_address || '',
          });
        }
      }}
    />
  );
}
