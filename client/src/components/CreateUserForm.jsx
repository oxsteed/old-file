import { useState } from 'react';
import { Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import adminApi from '../lib/adminApi';
import CountrySelect from './CountrySelect';
import RegionInput from './RegionInput';
import PostalCodeInput from './PostalCodeInput';
import { detectCountryFromLocale } from '../lib/countries';
import { useTranslation } from 'react-i18next';

/**
 * Full user creation form used by super-admins.
 * Submits to POST /admin/super/users/create-full.
 *
 * Props:
 *   onCreated  – callback(user) fired after successful creation
 *   onCancel   – callback fired when the user clicks Cancel
 */
const ACCOUNT_TYPES = [
  { value: 'customer', labelKey: 'customer', hintKey: 'customer' },
  { value: 'helper', labelKey: 'helper', hintKey: 'helper' },
  { value: 'helper_pro', labelKey: 'helperPro', hintKey: 'helperPro' },
  { value: 'broker', labelKey: 'broker', hintKey: 'broker' },
  { value: 'logistics', labelKey: 'logistics', hintKey: 'logistics' },
  { value: 'business_owner', labelKey: 'businessOwner', hintKey: 'businessOwner' },
  { value: 'consultant', labelKey: 'consultant', hintKey: 'consultant' },
  { value: 'tool_owner', labelKey: 'toolOwner', hintKey: 'toolOwner' },
  { value: 'franchise_applicant', labelKey: 'franchiseApplicant', hintKey: 'franchiseApplicant' },
  { value: 'life_only', labelKey: 'lifeOnly', hintKey: 'lifeOnly' },
  { value: 'business_manager', labelKey: 'businessManager', hintKey: 'businessManager' },
  { value: 'business_representative', labelKey: 'businessRepresentative', hintKey: 'businessRepresentative' },
  { value: 'business_employee', labelKey: 'businessEmployee', hintKey: 'businessEmployee' },
  { value: 'business_support_agent', labelKey: 'businessSupportAgent', hintKey: 'businessSupportAgent' },
  { value: 'employee', labelKey: 'employee', hintKey: 'employee' },
  { value: 'operations_employee', labelKey: 'operationsEmployee', hintKey: 'operationsEmployee' },
  { value: 'compliance_employee', labelKey: 'complianceEmployee', hintKey: 'complianceEmployee' },
  { value: 'admin', labelKey: 'admin', hintKey: 'admin' },
  { value: 'super_admin', labelKey: 'superAdmin', hintKey: 'superAdmin' },
];

// Must match the Postgres enum subscription_status defined in
// server/migrations/001_initial_schema.sql:
//   ('none', 'trialing', 'active', 'past_due', 'cancelled', 'paused')
// Mismatches here surface as cryptic 500 errors from the backend.
const SUBSCRIPTION_STATUSES = [
  { value: 'none',      labelKey: 'none' },
  { value: 'trialing',  labelKey: 'trialing' },
  { value: 'active',    labelKey: 'active' },
  { value: 'past_due',  labelKey: 'pastDue' },
  { value: 'cancelled', labelKey: 'cancelled' },
  { value: 'paused',    labelKey: 'paused' },
];

const INITIAL = {
  email: '',
  password: '',
  first_name: '',
  last_name: '',
  phone: '',
  country: detectCountryFromLocale('US'),
  city: '',
  state: '',
  zip_code: '',
  account_type: 'customer',
  membership_tier: '',
  subscription_status: 'none',
  in_person_verification: {
    email: { verified: false, id_document_type: '', note: '' },
    background_check: { verified: false, id_document_type: '', note: '' },
  },
  logistics_role: '',
  business_name: '',
  notes: '',
};

export default function CreateUserForm({ onCreated, onCancel }) {
  const { t } = useTranslation();
  const [form,        setForm]        = useState(INITIAL);
  const [submitting,  setSubmitting]  = useState(false);
  const [errors,      setErrors]      = useState({});
  const [serverError, setServerError] = useState(null);
  const [success,     setSuccess]     = useState(null);

  const setField = (key, value) => setForm(f => ({ ...f, [key]: value }));

  // One row per verification type. The label reuses the old checkbox copy:
  // it names the thing being verified, now in person instead of by tick.
  // Dec 2 audit batch (D-1101): no identity row — identity is verified by
  // Didit only; a single admin can no longer attest it in person.
  const VERIFICATION_TYPES = [
    { key: 'email', labelKey: 'emailVerified' },
    { key: 'background_check', labelKey: 'backgroundCheckPassed' },
  ];
  const ID_DOCUMENT_TYPES = [
    { value: 'passport', labelKey: 'passport' },
    { value: 'drivers_license', labelKey: 'driversLicense' },
    { value: 'national_id', labelKey: 'nationalId' },
    { value: 'other', labelKey: 'other' },
  ];
  const setVerification = (type, patch) => setForm(f => ({
    ...f,
    in_person_verification: {
      ...f.in_person_verification,
      [type]: { ...f.in_person_verification[type], ...patch },
    },
  }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrors({});
    setServerError(null);
    setSuccess(null);
    setSubmitting(true);

    try {
      const payload = { ...form };
      // Strip empty strings on optional fields so backend defaults apply
      ['membership_tier', 'business_name', 'notes', 'phone',
       'city', 'state', 'zip_code', 'logistics_role'].forEach(k => {
        if (payload[k] === '') payload[k] = null;
      });
      // country always sent (backend defaults to 'US' but be explicit)

      // In-person verification: send only the types the admin attested in
      // person. Anything unchecked is absent, and the account is born
      // unverified for that type.
      const inPerson = {};
      for (const [type, entry] of Object.entries(form.in_person_verification)) {
        if (!entry.verified) continue;
        inPerson[type] = {
          verified: true,
          id_document_type: entry.id_document_type === '' ? undefined : entry.id_document_type,
          note: entry.note === '' ? undefined : entry.note,
        };
      }
      payload.in_person_verification = inPerson;

      const { data } = await adminApi.post(
        '/admin/super/users/create-full', payload
      );

      setSuccess(t('adminCreateUser.success', { email: data.user?.email || form.email }));
      setForm(INITIAL);
      if (onCreated) onCreated(data.user);
    } catch (err) {
      const resp = err.response?.data;
      if (resp?.fields) {
        setErrors(resp.fields);
      }
      // Backend may return { error, detail } - show the underlying detail to
      // super-admins so schema/enum/validation problems are debuggable.
      const baseMsg = resp?.error || t('adminCreateUser.createFailed');
      const detail  = resp?.detail;
      setServerError(detail ? `${baseMsg} (${detail})` : baseMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const fieldErr = (k) => errors[k]
    ? <p className="text-xs text-fg-red-muted mt-1">{errors[k]}</p>
    : null;

  const inputCls =
    'w-full px-3 py-2 rounded-md bg-surf-gray-900 border border-line-gray-700 ' +
    'text-fg-gray-strong placeholder:text-fg-gray-muted focus:outline-none ' +
    'focus:border-line-orange-500 focus:ring-1 focus:ring-line-orange-500';

  const labelCls = 'block text-xs font-medium text-fg-gray-muted mb-1';
  const isLogisticsEmployeeType = ['employee', 'operations_employee', 'compliance_employee'].includes(form.account_type);

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {serverError && (
        <div className="flex items-start gap-2 p-3 rounded-md bg-surf-red-950 border border-line-red-800 text-fg-red text-sm">
          <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
          <span>{serverError}</span>
        </div>
      )}

      {success && (
        <div className="flex items-start gap-2 p-3 rounded-md bg-surf-green-950 border border-green-800 text-fg-green text-sm">
          <CheckCircle2 size={16} className="flex-shrink-0 mt-0.5" />
          <span>{success}</span>
        </div>
      )}

      {/* Identity */}
      <section>
        <h3 className="text-sm font-semibold text-fg-gray-strong mb-3">{t('adminCreateUser.identity')}</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className={labelCls}>{t('adminCreateUser.firstNameRequired')}</label>
            <input
              type="text"
              className={inputCls}
              value={form.first_name}
              onChange={e => setField('first_name', e.target.value)}
              required
              autoComplete="off"
            />
            {fieldErr('first_name')}
          </div>
          <div>
            <label className={labelCls}>{t('adminCreateUser.lastNameRequired')}</label>
            <input
              type="text"
              className={inputCls}
              value={form.last_name}
              onChange={e => setField('last_name', e.target.value)}
              required
              autoComplete="off"
            />
            {fieldErr('last_name')}
          </div>
          <div>
            <label className={labelCls}>{t('adminCreateUser.emailRequired')}</label>
            <input
              type="email"
              className={inputCls}
              value={form.email}
              onChange={e => setField('email', e.target.value)}
              required
              autoComplete="off"
            />
            {fieldErr('email')}
          </div>
          <div>
            <label className={labelCls}>{t('adminCreateUser.passwordRequired')}</label>
            <input
              type="password"
              className={inputCls}
              value={form.password}
              onChange={e => setField('password', e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
            {fieldErr('password')}
          </div>
          <div>
            <label className={labelCls}>{t('adminCreateUser.phone')}</label>
            <input
              type="tel"
              className={inputCls}
              value={form.phone}
              onChange={e => setField('phone', e.target.value)}
              autoComplete="off"
            />
          </div>
          <div>
            <label className={labelCls}>{t('adminCreateUser.businessName')}</label>
            <input
              type="text"
              className={inputCls}
              value={form.business_name}
              onChange={e => setField('business_name', e.target.value)}
              autoComplete="off"
            />
          </div>
        </div>
      </section>

      {/* Location */}
      <section>
        <h3 className="text-sm font-semibold text-fg-gray-strong mb-3">{t('adminCreateUser.location')}</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
          <div>
            <label className={labelCls}>{t('adminCreateUser.countryRequired')}</label>
            <CountrySelect
              className={inputCls}
              value={form.country}
              onChange={(code) => setForm(f => ({
                ...f,
                country: code,
                // Reset state/zip when the country changes - they're
                // country-specific.
                state: '',
                zip_code: '',
              }))}
              includeBlank={false}
              required
            />
            {fieldErr('country')}
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className={labelCls}>{t('adminCreateUser.city')}</label>
            <input
              type="text"
              className={inputCls}
              value={form.city}
              onChange={e => setField('city', e.target.value)}
            />
          </div>
          <div>
            <label className={labelCls}>{t('adminCreateUser.stateRegion')}</label>
            <RegionInput
              className={inputCls}
              country={form.country}
              value={form.state}
              onChange={(v) => setField('state', v)}
            />
            {fieldErr('state')}
          </div>
          <div>
            <label className={labelCls}>{t('adminCreateUser.postalCode')}</label>
            <PostalCodeInput
              className={inputCls}
              country={form.country}
              value={form.zip_code}
              onChange={(v) => setField('zip_code', v)}
            />
            {fieldErr('zip_code')}
          </div>
        </div>
      </section>

      {isLogisticsEmployeeType && (
        <section>
          <h3 className="text-sm font-semibold text-fg-gray-strong mb-3">{t('adminCreateUser.internalWorkspace')}</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>{t('adminCreateUser.logisticsRole')}</label>
              <select
                className={inputCls}
                value={form.logistics_role}
                onChange={e => setField('logistics_role', e.target.value)}
              >
                <option value="">{t('adminCreateUser.logisticsDefault')}</option>
                <option value="logistics_coordinator">{t('adminCreateUser.logisticsRoles.coordinator')}</option>
                <option value="sourcing_operator">{t('adminCreateUser.logisticsRoles.sourcing')}</option>
                <option value="warehouse_operator">{t('adminCreateUser.logisticsRoles.warehouse')}</option>
                <option value="compliance_reviewer">{t('adminCreateUser.logisticsRoles.compliance')}</option>
              </select>
              <p className="text-xs text-fg-gray-muted mt-2">
                {t('adminCreateUser.logisticsHint')}
              </p>
              {fieldErr('logistics_role')}
            </div>
          </div>
        </section>
      )}

      {/* Account */}
      <section>
        <h3 className="text-sm font-semibold text-fg-gray-strong mb-3">{t('adminCreateUser.account')}</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className={labelCls}>{t('adminCreateUser.accountTypeRequired')}</label>
            <select
              className={inputCls}
              value={form.account_type}
              onChange={e => setField('account_type', e.target.value)}
            >
              {ACCOUNT_TYPES.map((accountType) => (
                <option key={accountType.value} value={accountType.value}>
                  {t(`adminCreateUser.accountTypes.${accountType.labelKey}`)}
                </option>
              ))}
            </select>
            {fieldErr('role')}
            <p className="text-xs text-fg-gray-muted mt-2">
              {t(`adminCreateUser.accountTypeHints.${ACCOUNT_TYPES.find((accountType) => accountType.value === form.account_type)?.hintKey}`)}
            </p>
          </div>
          <div>
            <label className={labelCls}>{t('adminCreateUser.membershipTier')}</label>
            <input
              type="text"
              className={inputCls}
              value={form.membership_tier}
              onChange={e => setField('membership_tier', e.target.value)}
              placeholder={t('adminCreateUser.membershipPlaceholder')}
            />
          </div>
          <div>
            <label className={labelCls}>{t('adminCreateUser.subscriptionStatus')}</label>
            <select
              className={inputCls}
              value={form.subscription_status}
              onChange={e => setField('subscription_status', e.target.value)}
            >
              {SUBSCRIPTION_STATUSES.map(s => (
                <option key={s.value} value={s.value}>{t(`adminCreateUser.subscriptionStatuses.${s.labelKey}`)}</option>
              ))}
            </select>
          </div>
        </div>

        {/* In-person verification: the old checkboxes sent flags the
            server ignored (ADM-176). A type counts only when the admin
            attests here, with the ID shown; the record is saved with the
            admin, the time, and the note. */}
        <div className="mt-4">
          <h4 className="text-sm font-medium text-fg-gray-strong mb-1">{t('adminCreateUser.inPersonVerification')}</h4>
          <p className="text-xs text-fg-gray-muted mb-3">{t('adminCreateUser.inPersonVerificationHint')}</p>
          <div className="space-y-3">
            {VERIFICATION_TYPES.map(({ key, labelKey }) => {
              const entry = form.in_person_verification[key];
              return (
                <div key={key} className="rounded-md border border-line-gray-800 p-3">
                  <label className="inline-flex items-center gap-2 text-sm text-fg-gray">
                    <input
                      type="checkbox"
                      checked={entry.verified}
                      onChange={e => setVerification(key, { verified: e.target.checked })}
                      className="rounded bg-surf-gray-900 border-line-gray-700"
                    />
                    {t(`adminCreateUser.${labelKey}`)}
                  </label>
                  {entry.verified && (
                    <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label className={labelCls}>{t('adminCreateUser.idDocumentTypeRequired')}</label>
                        <select
                          className={inputCls}
                          value={entry.id_document_type}
                          required
                          onChange={e => setVerification(key, { id_document_type: e.target.value })}
                        >
                          <option value="">{t('adminCreateUser.idDocumentTypeSelect')}</option>
                          {ID_DOCUMENT_TYPES.map((idType) => (
                            <option key={idType.value} value={idType.value}>
                              {t(`adminCreateUser.idDocumentTypes.${idType.labelKey}`)}
                            </option>
                          ))}
                        </select>
                        {fieldErr(`in_person_verification.${key}`)}
                      </div>
                      <div>
                        <label className={labelCls}>{t('adminCreateUser.verificationNote')}</label>
                        <input
                          type="text"
                          className={inputCls}
                          value={entry.note}
                          maxLength={500}
                          placeholder={t('adminCreateUser.verificationNotePlaceholder')}
                          onChange={e => setVerification(key, { note: e.target.value })}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Notes */}
      <section>
        <label className={labelCls}>{t('adminCreateUser.internalNotes')}</label>
        <textarea
          className={inputCls + ' min-h-[80px]'}
          value={form.notes}
          onChange={e => setField('notes', e.target.value)}
          placeholder={t('adminCreateUser.notesPlaceholder')}
        />
      </section>

      <div className="flex items-center justify-end gap-3 pt-2 border-t border-line-gray-800">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="px-4 py-2 rounded-md text-sm text-fg-gray hover:text-fg-white"
          >
            {t('common.cancel')}
          </button>
        )}
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium bg-solid-orange hover:bg-solid-orange-hover text-on-solid disabled:opacity-85"
        >
          {submitting && <Loader2 size={16} className="animate-spin" />}
          {submitting ? t('adminCreateUser.creating') : t('adminCreateUser.createUser')}
        </button>
      </div>
    </form>
  );
}
