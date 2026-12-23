import React, { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MapPin, Navigation, Wifi } from 'lucide-react';
import type { LocationInfo } from '../../types/helperProfile';
import { suggestLocation } from '../../api/geo';
import SectionCard from './ui/SectionCard';

interface LocationSectionProps {
  location: LocationInfo;
  customerSnapshot?: boolean;
  /** Render only the content, with no card chrome or header (for embedding inside an accordion panel). */
  bare?: boolean;
}

/** Resolve a public profile's city/state/zip through the shared geo provider. */
async function geocodeCityStateZip(
  city: string,
  state: string,
  zip: string,
): Promise<[number, number] | null> {
  const parts = [city, state, zip, 'USA'].filter(Boolean).join(', ');
  if (!city.trim() && !state.trim()) return null;
  const [place] = await suggestLocation(parts);
  if (place?.lat == null || place?.lng == null) return null;
  const lat = Number(place.lat);
  const lng = Number(place.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) ? [lat, lng] : null;
}

const ServiceAreaMapLazy = React.lazy(() => import('./ServiceAreaMapAws'));

const LocationSection: React.FC<LocationSectionProps> = ({ location, customerSnapshot = false, bare = false }) => {
  const { t } = useTranslation();
  const [center, setCenter] = useState<[number, number] | null>(null);
  const [geoFailed, setGeoFailed] = useState(false);
  const [loadingMap, setLoadingMap] = useState(true);

  const hasCoords =
    location.serviceLat != null &&
    location.serviceLng != null &&
    Number.isFinite(location.serviceLat) &&
    Number.isFinite(location.serviceLng);

  useEffect(() => {
    let cancelled = false;

    async function resolveCenter() {
      setLoadingMap(true);
      setGeoFailed(false);

      if (hasCoords) {
        setCenter([location.serviceLat as number, location.serviceLng as number]);
        setLoadingMap(false);
        return;
      }

      try {
        const resolved = await geocodeCityStateZip(
          location.city,
          location.state,
          location.zip,
        );
        if (cancelled) return;
        if (resolved) {
          setCenter(resolved);
        } else {
          setGeoFailed(true);
          setCenter(null);
        }
      } catch {
        if (!cancelled) {
          setGeoFailed(true);
          setCenter(null);
        }
      } finally {
        if (!cancelled) setLoadingMap(false);
      }
    }

    resolveCenter();
    return () => {
      cancelled = true;
    };
  }, [
    hasCoords,
    location.serviceLat,
    location.serviceLng,
    location.city,
    location.state,
    location.zip,
  ]);

  // G4R2-A2: an unset radius is unknown, not 10 miles. No circle and
  // no serves-up-to line until the helper records one.
  const radiusMiles = useMemo(
    () => (location.serviceRadius != null && Number(location.serviceRadius) > 0
      ? Number(location.serviceRadius) : null),
    [location.serviceRadius],
  );

  const place = [location.city, location.state].filter(Boolean).join(', ');
  const mapAria = place
    ? t('helperProfile.location.serviceAreaMapAria', { city: location.city || '', state: location.state || '' })
    : t('helperProfile.location.serviceAreaMapAriaFallback');

  return (
    <SectionCard id="location" title={t('helperProfile.location.title')} bare={bare}>
      <div className="space-y-4">
        {/* Map */}
        <div
          className="relative h-44 rounded-xl overflow-hidden bg-surf-gray-800 border border-line-gray-700"
          role="region"
          aria-label={mapAria}
        >
          {customerSnapshot && <p className="p-4 text-sm text-fg-gray-muted">{t('adminProfileVisibility.customerMapOmitted')}</p>}
          {!customerSnapshot && loadingMap && (
            <div
              className="absolute inset-0 flex items-center justify-center bg-surf-gray-900/80 z-[5]"
              aria-busy="true"
              aria-live="polite"
            >
              <span className="text-xs text-fg-gray-muted">{t('helperProfile.location.mapLoading')}</span>
            </div>
          )}

          {!loadingMap && center && !geoFailed && (
            <React.Suspense
              fallback={
                <div className="h-full flex items-center justify-center">
                  <span className="text-xs text-fg-gray-muted">{t('helperProfile.location.mapLoading')}</span>
                </div>
              }
            >
              <ServiceAreaMapLazy center={center} radiusMiles={radiusMiles} />
            </React.Suspense>
          )}

          {!loadingMap && (!center || geoFailed) && (
            <div className="relative h-full flex items-center justify-center">
              <svg
                className="absolute inset-0 w-full h-full opacity-10"
                xmlns="http://www.w3.org/2000/svg"
                aria-hidden="true"
              >
                <defs>
                  <pattern id="grid-loc-fallback" width="24" height="24" patternUnits="userSpaceOnUse">
                    <path d="M 24 0 L 0 0 0 24" fill="none" stroke="white" strokeWidth="0.5" />
                  </pattern>
                </defs>
                <rect width="100%" height="100%" fill="url(#grid-loc-fallback)" />
              </svg>
              <div className="relative flex flex-col items-center gap-1">
                <div className="w-20 h-20 rounded-full border-2 border-brand-500/40 flex items-center justify-center">
                  <div className="w-12 h-12 rounded-full border-2 border-brand-500/60 flex items-center justify-center">
                    <div className="w-4 h-4 rounded-full bg-brand-500" />
                  </div>
                </div>
                <p className="text-xs text-fg-gray-muted mt-2 px-2 text-center">
                  {geoFailed
                    ? t('helperProfile.location.mapUnavailable')
                    : t('helperProfile.location.noLocationSet')}
                </p>
              </div>
            </div>
          )}

          <p className="absolute bottom-2 start-2 end-2 text-[10px] text-fg-gray-muted z-[10] pointer-events-none bg-surf-gray-950/70 rounded px-2 py-1">
            {t('helperProfile.location.mapDisclaimer')}
          </p>
        </div>

        {/* Details */}
        <div className="space-y-3 pt-2">
          <div className="flex items-start gap-3">
            <MapPin className="w-4 h-4 text-fg-brand-muted mt-0.5 flex-shrink-0" aria-hidden="true" />
            <div>
              {[location.city, location.state].filter(Boolean).length > 0 ? (
                <p className="text-sm text-fg-white font-medium">
                  {[location.city, location.state].filter(Boolean).join(', ')}{location.zip ? ` ${location.zip}` : ''}
                </p>
              ) : (
                <p className="text-sm text-fg-gray-muted">{t('helperProfile.location.noLocationSet')}</p>
              )}
              <p className="text-xs text-fg-gray-muted mt-0.5">{t('helperProfile.location.basedIn')}</p>
            </div>
          </div>

          {radiusMiles != null && (<div className="flex items-start gap-3">
            <Navigation className="w-4 h-4 text-fg-brand-muted mt-0.5 flex-shrink-0" aria-hidden="true" />
            <div>
              <p className="text-sm text-fg-white font-medium">
                {t('helperProfile.location.servesUpTo', {
                  radius: location.serviceRadius,
                  unit: location.radiusUnit === 'miles' ? t('helperProfile.location.miles') : t('helperProfile.location.km'),
                })}
              </p>
              <p className="text-xs text-fg-gray-muted mt-0.5">{t('helperProfile.location.serviceRadiusNote')}</p>
            </div>
          </div>)}

          {location.servesRemotely && (
            <div className="flex items-start gap-3">
              <Wifi className="w-4 h-4 text-fg-brand-muted mt-0.5 flex-shrink-0" aria-hidden="true" />
              <div>
                <p className="text-sm text-fg-white font-medium">{t('helperProfile.location.remoteAvailable')}</p>
                {location.remoteNote && (
                  <p className="text-xs text-fg-gray-muted mt-0.5">{location.remoteNote}</p>
                )}
              </div>
            </div>
          )}
        </div>

        <p className="text-xs text-fg-gray border-t border-line-gray-800 pt-3">
          {t('helperProfile.location.outsideArea')}
        </p>
      </div>
    </SectionCard>
  );
};

export default LocationSection;
