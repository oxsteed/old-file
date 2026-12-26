# Logistics section honesty (D-3050..D-3051)

Quality and long-term stability prioritized over speed. Default ON:
no flag, the honest state is the only state.

- Long-term system: the shared async honest state (D-2480, D-2970).
  Secondary reads settle independently; failure is named through the
  shared `SectionLoadError` notice (`common.sectionLoadFailed` /
  `common.retry`, reused in all five locales) with a retry that
  reruns the fetch. Stale rows stay on screen and no failed read
  renders as an empty section or a missing bond.
- Deletions: the silent driver-offers catch in `OxsteedParcelsPage`
  (a failed read rendered as no offers and no bond, wiping stale
  bond truth), the all-or-nothing stations/mine load (one failure
  emptied both, including a false "no shipments"), the raw server
  English action error, and the three silent participant catches in
  `DeliveryDetailPage` (exceptions, documents, disputes resolving to
  empty or hidden). A non-participant preview no longer fetches the
  participant-only reads at all, so no permission failure is dressed
  as data; a participant failure is named per section, with the
  section itself shown even when nothing stale exists.
- Gate: `client/scripts/asyncHonestState.test.mjs` pins the deleted
  silent-catch class on both surfaces, every named section, the
  false-empty guards, and the no-raw-server-English rule. Full
  client `build:ci` and exact-head CI green before merge to `backup`.

## Decisions (flippable)

- D-3050: parcels stations, mine, and driver offers each load and
  retry independently; failure keeps stale stations, shipments,
  offers, and bond, suppresses the mine empty state (also until the
  first successful load), and action errors use the translated
  `oxsteedParcels.error` key, never raw server text.
- D-3051: delivery exceptions, documents, and disputes settle
  independently for participants only; failure keeps stale rows,
  suppresses each empty state, shows the section with a retry even
  with nothing stale, and changing job clears the prior job's rows.
