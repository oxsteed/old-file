// KitchenPairingPage — public setup entry for fresh kitchen tablets.
//
// A tablet with no staff login and no pairing token cannot reach the kitchen
// display (DeviceOrStaffRoute sends it to /login), so it needs a standalone
// entry point: this page renders the restaurant name/header, the
// DisplayPairingCode widget, and a "back to kitchen display" link. Public:
// no auth, no token required. The pairing code still must be claimed by the
// owner in the dashboard before the tablet can load tickets.
import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import DisplayPairingCode from '../../components/DisplayPairingCode';
import { getFoodRestaurant } from '../../api/food';
import '../../styles/FoodPages.css';
import '../../styles/FoodExperience.css';
import '../../styles/FoodDeviceExperience.css';
import './DeviceFleet.css';
import TenantIdentity, { PoweredByOxSteed } from '../../components/TenantIdentity';

export default function KitchenPairingPage() {
  const { restaurantId } = useParams();
  const { t } = useTranslation();
  const [tenant, setTenant] = useState(null);

  useEffect(() => {
    let alive = true;
    getFoodRestaurant(restaurantId)
      .then((result) => {
        const profile = result?.restaurant;
        if (alive && profile?.id != null && String(profile.id) === String(restaurantId)) {
          setTenant({ restaurantId: String(restaurantId), name: profile.display_name || profile.name, logoUrl: profile.logo_url });
        }
      })
      .catch(() => {
        // The header falls back to the generic title; pairing still works.
      });
    return () => { alive = false; };
  }, [restaurantId]);

  const currentTenant = tenant?.restaurantId === String(restaurantId) ? tenant : null;
  return (
    <main className="fd-screen food-experience food-experience--device kitchen-pairing">
      <section className="food-device-panel kitchen-pairing-card">
        <TenantIdentity name={currentTenant?.name} logoUrl={currentTenant?.logoUrl}
          workspaceLabel={t('kitchenPairing.title')} size="lg" />
        <p className="fd-kds-meta">
        {t('kitchenPairing.intro')}
      </p>
      <p className="kitchen-pairing-actions">
        <Link className="fd-btn fd-btn-secondary" to={`/restaurants/kitchen/${restaurantId}`}>
          {t('kitchenPairing.backToKitchen')}
        </Link>
      </p>
      <DisplayPairingCode />
      </section>
      <PoweredByOxSteed />
    </main>
  );
}
