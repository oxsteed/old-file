# Business Hub shared workflow embedding scope

The Business Hub already mounts the shared HiringPipelineBoard, MessagingWorkspace and StaffScheduler for authorized tenants. Do not duplicate those products or change their server grants or launch rules.

The workspace key now resets each shared mounted child (and the Messages error boundary) on the existing viewer/auth epoch/business/role/grants/active-state transition. Staff and Hiring use local form and selection state; preserving a previous component instance across tenant changes could preserve an old draft or selection. No API paths, write payloads, permissions or service policy changed.

The actual mounted synthetic Business Hub navigation suite exercises two restaurant owners: open a new shift form, enter an unsaved start time, change the current business, verify the old form no longer remains, reopen it with a clean value, then navigate to the authorized Hiring room. Existing profile/hours/services, team, navigation, calendar, permissions and hidden-route expectations also passed. All synthetic writes remain limited to the prior six controlled profile/service fixture requests; no staff, hiring or message writes or external provider calls. Growth instrumentation and static i18n checks passed.

Existing Business Launch access and the first two careers marketplace browser checks also passed in a later sequential run; the remaining shared domain regressions were deliberately interrupted during a production deployment to avoid resource contention. This does not establish full fresh end-to-end shared messaging, hiring, creation wizard, or restaurant workforce acceptance. Those remain independent shared-sector regression checks, not authorization to change role grants or launch hidden rooms.
