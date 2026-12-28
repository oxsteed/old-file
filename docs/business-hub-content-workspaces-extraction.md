# Business Hub content-room presentation extraction

Base: `988a65ecbc5933cc472d3e214c92ce82d3ec096e`.

The seven previously inline presentation functions are moved without changing their bodies (verified exact against the base modulo named exports and imports):
- `BusinessTaxGoalsWorkspaces.jsx` holds Tax and Goals.
- `BusinessContentWorkspaces.jsx` holds Services, Gallery, Policies, FAQs, Hours.

No changes to their authorization, launch flags, API requests, mutation callbacks, financial figures or format rules. The active Service catalog and Calendar hours continue to be rendered via the same Hub branches. Tax, Goals, Gallery, Policies and FAQs remain launch-hidden; no new route is enabled, no presumed duplicate is deleted, and hidden features are **not** claimed as visually accepted. The moved explicit tracking controls retain their IDs (generator 4,520/4,520, no registry delta). Original navbar/footer remain untouched.

BusinessHubPage now contains 2,207 lines versus the original 4,710 (53% smaller), while every moved function is independently named, importable and maintainable. The overall source count is not used as a quality proxy.

## Remaining boundary

- Route/launch/tab/permission projection and canonical tab URL effects still live in the page; selected-business loading is already in its scoped hook. Consider a distinct tested tab-policy extraction next, preserving aliases, denial states and every current route.
- Profile/gallery/policy/FAQ/hours form orchestration and existing legacy modal presentations remain; active hours and service forms are highest priority for dialog/read consistency. Hidden rooms need an explicit launch or retirement decision before visual acceptance.
- Tax and Goals retain their existing legacy data/amount presentation; no change to the separate money contract was attempted. Their legacy read/mutation orchestration still needs a dedicated approved room review.
- No changes to any backend, production service, live data, payment/provider or separate previously documented security/financial issue.
