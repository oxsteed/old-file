import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMessageActionItems,
  formatMessageActionsLabel,
  shouldShowHeaderProviderChips,
  resolveThreadHeaderSecondary,
  resolveShellChrome,
  conversationDisplayName,
  conversationPreview,
} from '../src/components/messaging/messengerShellState.js';

test('message actions render common labels without separators or concatenation', () => {
  const items = buildMessageActionItems({ canEdit: true, canDelete: true });
  const label = formatMessageActionsLabel(items, {
    copy: 'Copy',
    edit: 'Edit',
    delete: 'Delete',
  });
  assert.equal(label, 'Copy Edit Delete');
  assert.ok(!label.includes('CopyEdit'));
  assert.ok(!label.includes('EditDelete'));
});

test('message actions copy-only when not own message', () => {
  const items = buildMessageActionItems({ canEdit: false, canDelete: false });
  assert.deepEqual(items, [{ id: 'copy', kind: 'action' }]);
});

test('header provider chips suppressed when toolbar present', () => {
  assert.equal(
    shouldShowHeaderProviderChips({ role: 'helper', hasProviderToolbar: true }),
    false,
  );
  assert.equal(
    shouldShowHeaderProviderChips({ role: 'helper', hasProviderToolbar: false }),
    true,
  );
  assert.equal(
    shouldShowHeaderProviderChips({ role: 'customer', hasProviderToolbar: false }),
    false,
  );
});

test('thread header secondary controls retain visible labels', () => {
  const secondary = resolveThreadHeaderSecondary({ translateEnabled: true });
  assert.equal(secondary.translateMode, 'labeled');
  assert.equal(secondary.advisorMode, 'labeled');
  assert.equal(secondary.translatePressed, true);
});

test('shell chrome demotes stats when compact or thread open', () => {
  const open = resolveShellChrome({ hasThread: true, compact: true });
  assert.equal(open.showHeroStats, false);
  assert.equal(open.showCompactSummary, true);
  assert.equal(open.demotePageActions, true);

  const inbox = resolveShellChrome({ hasThread: false, compact: true });
  assert.equal(inbox.showHeroStats, false);
  assert.equal(inbox.showSecondaryLinks, true);
});

test('conversation display helpers', () => {
  assert.equal(
    conversationDisplayName({ other_user_name: 'Ada' }),
    'Ada',
  );
  assert.equal(
    conversationPreview({ last_message: 'hi' }),
    'hi',
  );
});

test('profile-dock MessageBubble reuses shared MessageBubbleActions chrome', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const src = await readFile(
    join(root, 'src/components/helperProfile/chat/MessageBubble.tsx'),
    'utf8',
  );
  assert.ok(src.includes("from '../../messaging/MessageBubbleActions'"));
  assert.ok(src.includes("SharedMessengerShell.css"));
  assert.ok(src.includes('<MessageBubbleActions'));
  assert.ok(src.includes("t('helperProfile.chat.deleteConfirm')"));
  // No third parallel icon/emoji Copy-Edit-Delete chrome
  assert.ok(!src.includes('Copy className'));
  assert.ok(!src.includes('✏️'));
  assert.ok(!src.includes('🗑️'));
});

test('dock chat chrome demotes title and uses icon status', async () => {
  const { resolveDockChatChrome, normalizeTeamConversationItem } = await import(
    '../src/components/messaging/messengerShellState.js'
  );
  const dock = resolveDockChatChrome({ dockMode: true });
  assert.equal(dock.showPanelTitle, false);
  assert.equal(dock.statusMode, 'icon');
  assert.equal(dock.secondaryMode, 'icon');
  assert.equal(dock.compactHeader, true);

  const sidebar = resolveDockChatChrome({ dockMode: false });
  assert.equal(sidebar.showPanelTitle, true);
  assert.equal(sidebar.statusMode, 'full');
});

test('normalizeTeamConversationItem maps Team API rows for ConversationList', async () => {
  const { normalizeTeamConversationItem, conversationDisplayName } = await import(
    '../src/components/messaging/messengerShellState.js'
  );
  const item = normalizeTeamConversationItem(
    { id: 9, customer_name: 'Sam', conversation_type: 'team', last_message: 'ping' },
    'Team',
  );
  assert.equal(item.other_user_name, 'Sam');
  assert.equal(item.last_message_preview, 'ping');
  assert.equal(conversationDisplayName(item), 'Sam');

  const subjectOnly = normalizeTeamConversationItem(
    { id: 2, subject: 'Ops', conversation_type: 'team' },
    'Team',
  );
  assert.equal(subjectOnly.other_user_name, 'Ops');
});

test('Business Hub Messages uses the unified helper messaging workspace', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const src = await readFile(
    join(root, 'src/pages/BusinessHubPage.jsx'),
    'utf8',
  );
  assert.ok(
    src.includes("import MessagingWorkspace from '../components/messaging/MessagingWorkspace';")
      || src.includes("import('../components/messaging/MessagingWorkspace')"),
    'Business Hub Messages must use the shared workspace, either eagerly or through the lazy loader',
  );
  assert.ok(src.includes('<MessagingWorkspace key={workspaceScopeKey} role="helper" businessId={bizId} embedded />'));
  assert.ok(src.includes('<TabErrorBoundary key={workspaceScopeKey} label={t(\'businessHub.tabMessagesLabel\')} resetKey="messages">'));
});

test('provider chat tools stay shared across helper and business routes', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const workspace = await readFile(
    join(root, 'src/components/messaging/MessagingWorkspace.jsx'),
    'utf8',
  );
  const thread = await readFile(
    join(root, 'src/components/messaging/ConversationThread.jsx'),
    'utf8',
  );
  const toolbar = await readFile(
    join(root, 'src/components/messaging/ProviderMessengerToolbar.jsx'),
    'utf8',
  );
  assert.equal(workspace.split("providerMode={Boolean(businessId || (selectedConversation && threadRole === 'helper'))}").length - 1, 2);
  assert.ok(!workspace.includes('providerMode={helperRoute}'), 'a route alone cannot grant provider tools');
  assert.ok(thread.includes('providerMode = role === \'helper\''));
  assert.ok(thread.includes('const providerActions = canUseProviderTools ? providerConversationActionItems'));
  assert.ok(toolbar.includes('onClick={onQuote}'));
  assert.ok(toolbar.includes('onClick={onPaymentRequest}'));
  assert.ok(toolbar.includes('onClick={onAgreement}'));
  assert.ok(toolbar.includes('onClick={onSchedule}'));
});

test('inbox work area is not followed by promotional cards', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const workspace = await readFile(join(root, 'src/components/messaging/MessagingWorkspace.jsx'), 'utf8');
  assert.ok(!workspace.includes('messages-guide'));
  assert.ok(workspace.includes('messages-empty-side'), 'keep guidance for a genuinely empty inbox');
});

test('personal zero-conversation onboarding uses the full canvas while business inbox remains operational', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const workspace = await readFile(join(root, 'src/components/messaging/MessagingWorkspace.jsx'), 'utf8');
  const styles = await readFile(join(root, 'src/components/messaging/SharedMessengerShell.css'), 'utf8');

  assert.match(workspace, /const showStandaloneEmpty = !businessId && !loading && !starting && !hasThread && !showArchived && conversations\.length === 0/);
  assert.ok(workspace.includes('business-inbox-empty'), 'business empty state stays inside its inbox');
  assert.match(workspace, /messages-workspace--empty/);
  assert.ok(workspace.indexOf('{showStandaloneEmpty ? (') < workspace.indexOf('<div className="messages-inbox-pane">'));
  assert.match(styles, /\.messages-page\.workspace \.messages-workspace--empty\s*\{\s*display:\s*block;/);
  assert.match(styles, /\.messages-page\.workspace \.messages-workspace--empty > \.messages-empty\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1\.2fr\) minmax\(270px, 0\.8fr\)/s);
  assert.match(styles, /@media \(max-width: 1023px\)[\s\S]*?\.messages-page\.workspace \.messages-workspace\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\);/s);
  assert.match(styles, /@media \(max-width: 640px\)[\s\S]*?\.messages-page\.workspace \.messages-workspace--empty > \.messages-empty\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/s);
  assert.match(styles, /\.messages-workspace--empty > \.messages-empty\.messages-empty--error\s*\{\s*grid-template-columns:\s*minmax\(0, 1fr\);/);
});

test('deep-linked threads do not render the full empty-inbox guide in the inbox rail', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const workspace = await readFile(join(root, 'src/components/messaging/MessagingWorkspace.jsx'), 'utf8');
  const styles = await readFile(join(root, 'src/components/messaging/SharedMessengerShell.css'), 'utf8');

  assert.match(workspace, /hasThread \? <ConversationRailEmpty t=\{t\} onClose=\{closeThread\} \/>/);
  assert.match(workspace, /function ConversationRailEmpty\(\{ t, onClose \}\)/);
  assert.match(styles, /\.messages-page\.workspace \.messages-rail-empty\s*\{[\s\S]*?min-height:\s*280px;/);
});

test('archived conversation rows expose a direct restore action', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const list = await readFile(join(root, 'src/components/messaging/ConversationList.jsx'), 'utf8');
  const workspace = await readFile(join(root, 'src/components/messaging/MessagingWorkspace.jsx'), 'utf8');
  const styles = await readFile(join(root, 'src/components/messaging/SharedMessengerShell.css'), 'utf8');

  assert.match(list, /onRestore = null/);
  assert.match(list, /className="messages-row-restore"/);
  assert.match(list, /onRestore\(conv\)/);
  assert.match(workspace, /onRestore=\{canManageThreads \? \(conversation\) => restoreArchived\(conversation\.id\) : null\}/);
  assert.match(styles, /\.messages-row-restore\s*\{/);
});

test('archive recovery uses the business store and supports direct-linked threads', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const workspace = await readFile(join(root, 'src/components/messaging/MessagingWorkspace.jsx'), 'utf8');
  const thread = await readFile(join(root, 'src/components/messaging/ConversationThread.jsx'), 'utf8');
  const hook = await readFile(join(root, 'src/hooks/useConversationChat.js'), 'utf8');

  assert.match(workspace, /getBusinessConversations/);
  assert.match(workspace, /restoreBusinessConversation/);
  assert.match(workspace, /fetchArchived\(\{ append: true \}\)/);
  assert.match(workspace, /businessId=\{businessId\}/);
  assert.match(thread, /businessId: workspaceBusinessId = null/);
  assert.match(thread, /const archiveAction = businessReadOnly \? null : \(isArchived \? onRestore : onArchive\)/);
  // Business thread reads go through the business messages endpoint with an
  // explicit markRead param (read receipts only when the tab is visible).
  assert.match(hook, /\/businesses\/\$\{workspaceBusinessId\}\/messages\/\$\{conversationId\}/);
  assert.match(hook, /markRead/);
  assert.match(hook, /sendBusinessMessage\(workspaceBusinessId, conversationId/);
});

test('business workflow labels remain visible on small screens', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const toolbar = await readFile(join(root, 'src/components/messaging/ProviderMessengerToolbar.jsx'), 'utf8');
  const styles = await readFile(join(root, 'src/components/messaging/SharedMessengerShell.css'), 'utf8');
  for (const action of ['onQuote', 'onPaymentRequest', 'onAgreement', 'onSchedule', 'onContact']) {
    assert.ok(toolbar.includes(`onClick={${action}}`));
  }
  assert.match(styles, /\.provider-messenger-toolbar \.hide-sm \{\r?\n  display: inline !important;/);
});

test('message moderation stays in an accessible overflow menu', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const actions = await readFile(join(root, 'src/components/messaging/MessageBubbleActions.jsx'), 'utf8');
  assert.match(actions, /<details className="messages-bubble-overflow" onToggle=\{clampDetailsPopover\}>/);
  assert.match(actions, /<summary aria-label=\{t\('messages\.shell\.moreActions'\)\}>/);
  assert.match(actions, /messages\.reportMessage/);
  assert.match(actions, /messages\.blockUser/);
});

test('message composer stacks tools above a full-width reply row', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const styles = await readFile(join(root, 'src/components/messaging/SharedMessengerShell.css'), 'utf8');
  const sharedComposerRule = styles.match(/\.messages-composer,\s*\.bmt-team-composer\s*\{([^}]*)\}/s)?.[1] || '';
  assert.doesNotMatch(sharedComposerRule, /flex-direction:\s*column/);
  assert.match(styles, /\.messages-composer \{[^}]*flex-direction:\s*column;[^}]*align-items:\s*stretch;/s);
  assert.match(styles, /\.bmt-team-composer \{[^}]*flex-wrap:\s*wrap;/s);
  assert.match(styles, /\.messages-composer-row textarea\s*\{[^}]*flex:\s*1 1 auto/s);
});

test('global navigation switches to the existing compact menu before links wrap', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const navbar = await readFile(join(root, 'src/components/Navbar.jsx'), 'utf8');
  // CSP migration: the navbar stylesheet moved from the NAVBAR_STYLES
  // <style> block to Navbar.css; the compact-menu rules live there now.
  const navbarStyles = await readFile(join(root, 'src/components/Navbar.css'), 'utf8');
  assert.match(navbarStyles, /@media \(max-width: 1023px\)/);
  assert.match(navbar, /whiteSpace:\s*'nowrap'/);
  assert.match(navbarStyles, /max-width:\s*1600px/);
});

// D-3202 triage shell: rail order, scope counts, Details exceptions.
import {
  railConversations,
  scopeCounts,
  detailsExceptionCount,
  resolveStageContext,
} from '../src/components/messaging/messengerShellState.js';
import fs from 'node:fs';

test('avatar rail orders pinned, needs-reply, unread, recent; muted no badge rank', () => {
  const items = [
    { id: 'recent', last_message_at: '2026-12-23T10:00:00Z' },
    { id: 'unread', unread_count: 2, last_message_at: '2026-12-23T09:00:00Z' },
    { id: 'reply', needs_reply: true, last_message_at: '2026-12-23T08:00:00Z' },
    { id: 'pinned', is_pinned: true, last_message_at: '2026-12-20T08:00:00Z' },
    { id: 'muted', is_muted: true, unread_count: 5, last_message_at: '2026-12-23T11:00:00Z' },
  ];
  assert.deepEqual(
    railConversations(items, { userId: 'me' }).map((c) => c.id),
    ['pinned', 'reply', 'unread', 'muted', 'recent'],
  );
});

test('scope counts agree with side classification', () => {
  const items = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepEqual(scopeCounts(items, (c) => (c.id === 3 ? 'customer' : 'helper')),
    { all: 3, helper: 2, customer: 1 });
});

test('details exception count uses row facts only', () => {
  assert.equal(detailsExceptionCount(null), 0);
  assert.equal(detailsExceptionCount({ needs_reply: false }), 0);
  assert.equal(detailsExceptionCount({ needs_reply: true }), 1);
  assert.equal(detailsExceptionCount({ needs_reply: true, booking_status: 'quoted' }), 2);
  assert.equal(detailsExceptionCount({ booking_status: 'accepted' }), 0);
});

test('triage shell: 64px rail, focus remembered, details remembered, five locales', () => {
  const css = fs.readFileSync(new URL('../src/components/messaging/MsgShellV2.css', import.meta.url), 'utf8');
  assert.match(css, /grid-template-columns: 64px minmax\(300px, 360px\)/);
  assert.match(css, /is-focus-mode \.messages-inbox-pane/);
  assert.match(css, /msg-details-exception-badge/);
  const ws = fs.readFileSync(new URL('../src/components/messaging/MessagingWorkspace.jsx', import.meta.url), 'utf8');
  assert.match(ws, /oxs:msg-focus-mode:/);
  assert.match(ws, /oxs:msg-details-open:/);
  assert.match(ws, /ConversationAvatarRail/);
  assert.match(ws, /msgShell\.moreFilters/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(fs.readFileSync(new URL(`../src/locales/${lang}.json`, import.meta.url), 'utf8'));
    for (const key of ['avatarRail', 'railUnread', 'focusMode', 'exitFocusMode', 'moreFilters', 'detailsExceptions']) {
      assert.ok(catalog.msgShell[key], `${lang} msgShell.${key}`);
    }
  }
});

// D-3205 composer: one row, one merged plus panel.
test('composer is one row with merged plus panel, duplicates deleted', () => {
  const src = fs.readFileSync(new URL('../src/components/messaging/ConversationComposer.jsx', import.meta.url), 'utf8');
  assert.equal((src.match(/msg-plus-panel/g) || []).length, 1);
  assert.equal((src.match(/<WritingAssistant/g) || []).length, 1);
  assert.equal((src.match(/<MessageTemplates/g) || []).length, 1);
  assert.doesNotMatch(src, /popover === 'templates'/);
  const formAt = src.indexOf('messages-composer-row');
  const toolsAt = src.indexOf('messages-composer-tools');
  const areaAt = src.indexOf('<textarea', formAt);
  assert.ok(formAt > -1 && toolsAt > formAt && areaAt > toolsAt, 'tools inside the one row');
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(fs.readFileSync(new URL(`../src/locales/${lang}.json`, import.meta.url), 'utf8'));
    assert.ok(catalog.msgShell.dealTools && catalog.msgShell.writingTools, lang);
  }
});

// D-3206 stage context + keyboard-safe composer.
test('stage context derives one primary from facts only', () => {
  assert.deepEqual(resolveStageContext(null), { stage: 'unknown', primary: null });
  assert.equal(resolveStageContext({}, { isProviderSide: true }).primary.id, 'schedule');
  assert.equal(resolveStageContext({}).primary, null);
  assert.equal(resolveStageContext({ job: {}, quotes: [{ status: 'sent' }] }).stage, 'quoted');
  assert.equal(resolveStageContext({ job: {}, booking: {} }).stage, 'booked');
  const ws = fs.readFileSync(new URL('../src/components/messaging/MessagingWorkspace.jsx', import.meta.url), 'utf8');
  assert.match(ws, /--msg-keyboard-inset/);
  assert.match(ws, /--msg-visual-height/);
  const css = fs.readFileSync(new URL('../src/components/messaging/MsgShellV2.css', import.meta.url), 'utf8');
  assert.match(css, /msg-stage-primary/);
  assert.match(css, /var\(--msg-keyboard-inset/);
  assert.match(css, /var\(--msg-visual-height/);
  for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
    const catalog = JSON.parse(fs.readFileSync(new URL(`../src/locales/${lang}.json`, import.meta.url), 'utf8'));
    assert.equal(Object.keys(catalog.msgShell.stage).length, 5, lang);  }
});

// D-3213 live-acceptance fixes.
test('live acceptance: sheet grid, escape, footer, filters, POP, stage primary', () => {
  const css = fs.readFileSync(new URL('../src/components/messaging/MsgShellV2.css', import.meta.url), 'utf8');
  assert.match(css, /has-avatar-rail\.has-context-panel,[\s\S]*grid-template-columns: 64px minmax\(300px, 360px\) minmax\(0, 1fr\)/);
  assert.match(css, /msg-details-sheet-close \{[^}]*position: sticky/s);
  assert.match(css, /msg-media-image-error \{[^}]*max-width: 280px/s);
  const ws = fs.readFileSync(new URL('../src/components/messaging/MessagingWorkspace.jsx', import.meta.url), 'utf8');
  assert.match(ws, /event\.key === 'Escape'\) setDetailsOpen\(false\)/);
  assert.match(ws, /if \(detailsOpen\) setContextPanelCollapsed\(false\)/);
  assert.match(ws, /aria-pressed=\{filter === 'needs-reply'\}/);
  assert.doesNotMatch(ws, /needsReplyCount > 0 &&/);
  const footer = fs.readFileSync(new URL('../src/components/Footer.jsx', import.meta.url), 'utf8');
  assert.equal((footer.match(/copyrightSuffix/g) || []).length, 1);
  const panel = fs.readFileSync(new URL('../src/components/messaging/MessageContextPanel.jsx', import.meta.url), 'utf8');
  assert.match(panel, /popShare\.title/);
  assert.doesNotMatch(panel, /popShare\.button/);
  assert.equal(resolveStageContext({ job: {}, quotes: [{ status: 'sent' }] }).primary.id, 'quoteHistory');
});
