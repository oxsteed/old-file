// The one shared definition of "mobile" for the client: a viewport narrower
// than the Tailwind lg: breakpoint (1024px). Previously "mobile" was defined
// four different ways (SupportWidget fullscreen at <640px, FAB/sticky-bar
// colour and visibility at lg: = 1024px, the Navbar hamburger at 1360px,
// the PWA launcher offset at 640px), so tablets and narrow desktop windows
// got a mixed mobile/desktop UI. The Navbar 1360px rule is deliberately NOT
// part of this token: it is a nav-density breakpoint, not device identity.
//
// Emile's rule lives here too: below 1024px the support FAB and the sticky
// Book button are green; at 1024px and above they are dark.
export const MOBILE_BREAKPOINT_PX = 1024;

// Design system phase 1 (D-2091): the one breakpoint scale for new
// and changed code. CSS cannot read these constants, so index.css
// carries the same scale as its documented source of truth and
// media queries use these exact values: 480 / 768 / 1024 / 1280.
// The navbar collapses below 1024; 1024-1279 is its compact tier.
export const BREAKPOINTS_PX = Object.freeze({
  small: 480,
  medium: 768,
  large: 1024,
  xlarge: 1280,
});
export const NAVBAR_COMPACT_MAX_PX = 1279;

export function isMobileWidth(width, breakpoint = MOBILE_BREAKPOINT_PX) {
  return Number(width) < breakpoint;
}
