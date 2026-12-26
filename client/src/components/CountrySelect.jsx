import { useMemo } from 'react';
import { ALL_COUNTRIES, COUNTRY_CODES_SORTED } from '../lib/countries';
import { useTranslation } from 'react-i18next';

/**
 * Country dropdown driven by the shared `lib/countries.js` data.
 *
 * Props:
 *   value         – ISO-2 country code (e.g. 'US')
 *   onChange      – (code) => void
 *   id            – DOM id (optional, useful for label htmlFor)
 *   className     – extra classes for the <select>
 *   placeholder   – text for the empty option (default: 'Select a country')
 *   includeBlank  – render the empty option (default true)
 *   disabled      – disable the input
 *   localizeLabels – opt-in language-specific region names; value stays ISO-2
 */
export default function CountrySelect({
  value,
  onChange,
  id,
  className = '',
  placeholder = null,
  includeBlank = true,
  disabled = false,
  required = false,
  name = 'country',
  options = null,
  localizeLabels = false,
  ...rest
}) {
  const { t, i18n } = useTranslation('common');
  const locale = i18n?.resolvedLanguage || i18n?.language || 'en';
  const localizedNames = useMemo(() => {
    if (!localizeLabels || typeof Intl.DisplayNames !== 'function') return null;
    try {
      if (!Intl.DisplayNames.supportedLocalesOf([locale]).length) return null;
      return new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' });
    } catch {
      return null;
    }
  }, [localizeLabels, locale]);
  const countryLabel = code => {
    try { return localizedNames?.of(code) || ALL_COUNTRIES[code]; }
    catch { return ALL_COUNTRIES[code]; }
  };
  const resolvedPlaceholder = placeholder ?? t('forms.country.placeholder');

  return (
    <select
      id={id}
      name={name}
      value={value || ''}
      onChange={e => onChange(e.target.value)}
      disabled={disabled}
      required={required}
      className={className}
      {...rest}
    >
      {includeBlank && <option value="">{resolvedPlaceholder}</option>}
      {(options || COUNTRY_CODES_SORTED).map(code => (
        <option key={code} value={code}>{countryLabel(code)}</option>
      ))}
    </select>
  );
}
