# Handoff: fix/g7-property-bell-activity-guest-bar-g8

Base: backup 577660a8a (PR targets backup). Quality and long-term stability over speed.
Sources: docs/audits/self-audit-2026-12-14-2300-roadmap-group7.md (+slices A/B/C), docs/audits/self-audit-2026-12-15-0500-roadmap-group8.md (+slices), docs/audits/audit-fix-watermark.md.
Parked (do not build): F-A9/G7R-A3 intake trust, F-A10 consent alternative, 331 checklist shape, D-515 on-call rotation, G1-C1, G13-N1 retry, Q-items.

| Item | Status | Files | Decision |
|---|---|---|---|
| G7R-A1 threshold owner-only | done (untested) | portfolioService.js, PropertyConsolePanel.jsx, locales | D-2181 |
| G7R-A2 approval binding | done (untested) | workService.js selectQuote/requestApproval, maintenanceRequestController.js update | D-2182 |
| C-1 helper party leg + owner leg | done (untested) | businessMemberScope.js, messageController.js, chatThreadAccess.js, socketService.js | D-2183 |
| C-2 mention previews | done (untested) | workCommsService.js | D-2184 |
| C-3 dispatch conflict fail closed | done (untested) | bookingController.js | D-2185 |
| B-4 occupant notice | done (untested) | portfolioService.js | D-2186 |
| B-16 atomic reassign | done (untested) | portfolioService.js | D-2187 |
| G7R-A6 approver inbox quotes | todo | PropertyConsolePanel.jsx OwnerApprovalsSection | |
| B-13 owner-summary share UI | todo | PropertyConsolePanel.jsx IncidentsSection | |
| B-9 turnover/key bypass | todo | upkeepService.js | |
| B-12 unit_contact incidents/keys | todo | workService.js | |
| G7R-A4 vendor self-approve | todo | workService.js | |
| G7R-A5 RequestDetail dead for staff | todo | PropertyConsolePanel.jsx | |
| G7R-A7 quote/WO state edges | todo | workService.js | |
| G7R-A8 entry expiry/windows (consent default parked F-A10) | todo | workService.js, panel | |
| G7R-A9 unit-contact leaks | todo | | |
| G7R-A10 tenant/helper over-read | todo | maintenanceRequestController.js | |
| Bell/Activity/dashboard card | todo | | |
| Guest bottom bar item 30 | todo | | |
| G8 NEW-C1 refund units, NEW-1 launch readiness | todo | | |

Next steps: run targeted tests, finish remaining rows in order, gates, PR.
