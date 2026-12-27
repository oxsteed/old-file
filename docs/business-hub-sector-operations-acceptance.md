# Business Hub mounted sector operations acceptance

## Actual mounted coverage

BusinessHubPage selects the existing BusinessSectorOperationsWorkspace adapter only for the six sector room IDs and the current template/management grants. No launch, access, template selection, navigation, public profile or route changes. The six rooms map to 25 existing template slugs:

- Property: property_manager.
- Trades: trades_pro, electrician, auto_mechanic.
- Beauty: beauty_style, barbershop, hair_stylist, spa_skincare.
- Creative: photographer, creative_studio, graphic_design.
- Professional: accountant, consulting_coaching, legal_admin.
- Continuity: fitness_pro, wellness_therapy, nutrition_diet, mental_health, massage_therapist, care_trust, pet_services, tutoring_education, child_development, dog_walker, math_tutor.

These are six shared room implementations rather than 25 independent screens. The prior Trades read/scoping adapter remains; this pass exercises its actual normal view as well as the other five. Existing gate excludes these rooms when the template or management permission is absent. No dormant/hidden panel is activated.

## Verified improvements

- Six divergent but structurally identical metric card, section, input, text area and select helpers replaced by one local presentation module. Shared semantic card/surface treatments, responsive hero/type scale, consistent badges from existing semantic status tones, theme-aware fields, locally contained wrapping and 44px controls. Browser initially measured compact .bh-btn.sm targets at 40px; scoped correction brings them to at least 44px. All sector-specific labels, content, currency arithmetic, forms, options, API endpoints, tracking IDs and mutation parameters retained.
- Meaningful successful empty states for empty sector lists, using existing translated copy where provided and otherwise the existing common empty label. Adapter distinguishes network/invalid vs valid empty and retains existing scope generation/retry. The nullable/absent settings fallback is now a stable object; previously a fresh object on every render could repeatedly trigger the settings form effect. Malformed existing list values (used by join) or non-record rows now trigger the existing retry state rather than mounting a malformed form. Nullable values retain the original defaults; no guessed or normalized historical settings. Metrics definitions and existing numeric/default semantics unchanged.
- Property auxiliary canonical property list now uses the existing strict read option, loading/error/retry instead of silently treating a failed request as no properties. Preserve chosen property ID and label while the list is unavailable, existing free-text option and exact unit write payload. Existing source-scoped resource fencing is used rather than introducing any new auth or provider behavior.
- Existing inline delete handlers in Beauty, Creative, Professional, Property and Trades now catch failed requests and show localized failure. Existing confirmation and actual delete contracts are unchanged. Continuity already caught these errors.

## Synthetic acceptance

The committed client/scripts/businessHubSectorOperations.browser-check.cjs is an isolated source ESBuild + Chrome suite with actual lazy sector adapter, components, UI CSS, i18n and synthetic intercepted API. Passed with 1150px English and 320px Arabic RTL dark across all six rooms. Each room: failure, malformed settings, successful empty, normal rows, controls measured min 44x44, no document overflow/page errors; exact existing ordinary status update payload for Beauty, Continuity, Creative, Professional and Trades, strict property picker error/retry + canonical property selection and ordinary synthetic unit create payload; Beauty delete-rejection retains existing row; delayed old business read cannot overwrite new business rows. No real account, booking, order, payment, notification or provider. No backend tests/investigation or production access. Full combined production client build, prior actual workspace navigation/permission tests and broader CI still integration responsibilities. No claim of OS-level touch testing or all possible sector-specific lifecycle actions; these are representative mounted panel journeys. Public-facing template landing/profile, distinct operations outside the six rooms, g56, product/client/quote paths, navbar/footer remain outside this tranche.
