'use strict';

/**
 * Dec 2 audit batch B1 (D-1106): notification / recommendation deep links
 * must land on a tab the destination page actually reads. Twelve links
 * (dead-links S1-S12) silently fell through to a default tab: the page
 * either never read ?tab= (CalendarPage, CareersPage, MyCareerApplications
 * tracker) or did not accept the value (merchant reports/training/tasks,
 * portal kitchen, settings referrals, business-hub procurement, workspace
 * properties, careers interviews). This test pins the fixed targets and
 * fails if a dead ?tab= value re-appears in a notification link.
 *
 * S10/S11 (careers ?tab=agencies/?tab=talent) are NOT listed here: the
 * Dec 1 batch (D-1122) already routes those through hiringWorkspaceUrl
 * to /business/:id/workspace/hiring?hire_tab=, which HiringPipelineBoard
 * reads. This test asserts that central helper is still the only form.
 */
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const SERVER_DIR = path.join(REPO_ROOT, 'server');
const CLIENT_DIR = path.join(REPO_ROOT, 'client', 'src');

function read(rel) {
  return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
}

// Code without // line comments: the fix comments name the old dead URL
// they replaced, so a naive scan would flag its own documentation.
function codeOnly(src) {
  return src.replace(/\/\/.*$/gm, '');
}

function serverSources() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '__tests__') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) out.push(p);
    }
  };
  walk(SERVER_DIR);
  return out;
}

describe('franchise-apply Create account goes to /join (Dec 2 B3)', () => {
  test('no bare /register link survives in client sources', () => {
    // No bare /register route exists (only /register/:mode, which
    // redirects legacy modes). The franchise-apply sign-in panel linked
    // to it and 404d; /join is the account-creation route.
    const hits = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules') continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(jsx?|tsx?)$/.test(e.name)) {
          const src = codeOnly(fs.readFileSync(p, 'utf8'));
          if (/(to|href)=["']\/register["']/.test(src)) hits.push(path.relative(REPO_ROOT, p));
        }
      }
    };
    walk(CLIENT_DIR);
    expect(hits).toEqual([]);
    expect(read('client/src/pages/FranchiseIntakePage.jsx')).toContain('to="/join"');
  });
});

describe('launch-bounced links point at /dashboard directly (Dec 2 B2)', () => {
  test('no server link still targets a launch-bounced page', () => {
    // /planned-needs, /car-care and /upgrade all exist as routes but are
    // unconditionally redirected to /dashboard by getLaunchRedirect, so a
    // link to them is a pointless round-trip (and for /upgrade the redirect
    // drops the query string). D-1107: re-point to /dashboard instead.
    // The API endpoint /api/.../planned-needs and the App.jsx route itself
    // are not links and are out of scope for this scan.
    const dead = ["'/planned-needs'", "'/car-care'", '/upgrade?cancelled'];
    const hits = [];
    for (const file of serverSources()) {
      const src = codeOnly(fs.readFileSync(file, 'utf8'));
      for (const [i, line] of src.split('\n').entries()) {
        // Only link emissions count: the /planned-needs API route
        // definition in server/routes/admin.js is not a link.
        if (!/action_url|actionUrl|cancel_url/.test(line)) continue;
        for (const needle of dead) {
          if (line.includes(needle)) hits.push(`${path.relative(REPO_ROOT, file)}:${i + 1}: ${needle}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  test('the re-pointed targets are the ones actually emitted', () => {
    // A decided preferred-helper offer already has a published job. Its
    // owner notification now opens that actionable, authorized job detail
    // directly; the launch-hidden planned-needs route must stay hidden.
    const plannedNeeds = codeOnly(read('server/controllers/plannedNeedsController.js'));
    expect(plannedNeeds).toContain('userId:need.user_id');
    expect(plannedNeeds).toContain('action_url:`/jobs/${need.published_job_id}`');
    expect(read('client/src/App.jsx')).toContain('path="/jobs/:id"');
    expect(codeOnly(read('server/jobs/plannedNeedsScheduler.js'))).toContain("action_url: '/dashboard'");
    expect(codeOnly(read('server/jobs/vehicleServiceReminderNotices.js'))).toContain("action_url: '/dashboard'");
    // L3: the cancel URL keeps its ?cancelled=true signal on /dashboard
    // (the old /upgrade target lost it in the redirect); Dashboard.jsx
    // consumes it with a toast and clears the param.
    expect(codeOnly(read('server/controllers/subscriptionController.js'))).toContain('/dashboard?cancelled=true');
    const dashboard = read('client/src/pages/Dashboard.jsx');
    expect(dashboard).toContain("searchParams.get('cancelled') === 'true'");
    expect(dashboard).toContain("t('dashboard.checkoutCancelled')");
  });
});

describe('notification deep links land on a tab the page reads (Dec 2 B1)', () => {
  test('no dead ?tab= value survives in a server notification link', () => {
    const dead = [
      '/calendar?tab=recurring', // S2: no recurring view exists
      '/restaurants/merchant?tab=reports', // S3: merchant accepts operations only
      '/restaurants/merchant?tab=training', // S4: training is an ops module
      '/restaurants/merchant?tab=tasks', // S5: tasks live in myshift
      '/portal?tab=kitchen', // S6: the employee portal has no kitchen tab
      '/settings?tab=referrals', // S7: the tab key is 'referral' (singular)
      '/business-hub?tab=procurement', // S8: no procurement tab in Business Hub
      'workspace?tab=properties', // S9: the tab is 'maintenance'
      '/careers?tab=agencies', // S10: superseded by hiringWorkspaceUrl (D-1122)
      '/careers?tab=talent', // S11: superseded by hiringWorkspaceUrl (D-1122)
      '/careers/me?tab=interviews', // S12: interviews live in the tracker tab
    ];
    const hits = [];
    for (const file of serverSources()) {
      const src = codeOnly(fs.readFileSync(file, 'utf8'));
      for (const needle of dead) {
        if (src.includes(needle)) hits.push(`${path.relative(REPO_ROOT, file)}: ${needle}`);
      }
    }
    expect(hits).toEqual([]);
  });

  test('the fixed targets are the ones actually emitted', () => {
    const src = {
      booking: codeOnly(read('server/controllers/bookingController.js')),
      reports: codeOnly(read('server/services/restaurantScheduledReports.js')),
      training: codeOnly(read('server/controllers/restaurantTrainingController.js')),
      appFlow: codeOnly(read('server/controllers/restaurantAppFlowController.js')),
      team: codeOnly(read('server/services/restaurantPersona/teamService.js')),
      recs: codeOnly(read('server/controllers/recommendationController.js')),
      upkeep: codeOnly(read('server/services/propertyManager/upkeepService.js')),
      work: codeOnly(read('server/services/propertyManager/workService.js')),
      scheduling: codeOnly(read('server/services/careers/marketplace/scheduling.js')),
    };
    // S2: recurring bookings notify to the calendar itself (no view to land on).
    expect(src.booking).toContain("action_url: '/calendar'");
    expect(src.booking).not.toContain('?tab=recurring');
    // S3/S4: reports and training are modules inside the operations desk.
    expect(src.reports).toContain('/restaurants/merchant?tab=operations&ops=reports');
    expect(src.training).toContain('/restaurants/merchant?tab=operations&ops=training');
    // S5: crew tasks are listed in the My shift panel.
    expect(src.appFlow).toContain("action_url: '/restaurants/merchant?tab=myshift'");
    // S6: released kitchen tickets are visible on the kitchen display.
    expect(src.team).toContain('/restaurants/kitchen/${k.restaurant_id}');
    // S7/S8: singular referral tab; procurement lives under logistics.
    expect(src.recs).toContain("'/settings?tab=referral'");
    expect(src.recs).toContain("'/logistics/business-procurement'");
    // S9: property notifications land on the maintenance tab.
    expect(src.upkeep).toContain('/workspace/maintenance');
    expect(src.work).toContain('/workspace/maintenance');
    // S12: interview reminders land on the applications tab with the application.
    expect(src.scheduling).toContain('/careers/me?tab=applications&application=${app.id}');
  });

  test('the destination pages read the params the links send', () => {
    const calendar = read('client/src/pages/CalendarPage.jsx');
    expect(calendar).toContain("tab === 'bookingRequests'");
    expect(calendar).toContain("'booking-requests'");
    const merchant = read('client/src/pages/food/FoodMerchantPage.jsx');
    expect(merchant).toContain("'operations'");
    const applications = read('client/src/components/careers/worker/ApplicationsTab.jsx');
    expect(applications).toContain("searchParams.get('application')");
    expect(applications).toContain(':interviews');
    expect(applications).toContain(':messages');
    const hub = read('client/src/pages/BusinessHubPage.jsx');
    expect(hub).toContain("properties: 'maintenance'");
    const scope = read('client/src/utils/launchScope.js');
    expect(scope).toContain("'referral'");
  });
});
