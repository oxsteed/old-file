// Messages mobile refactor v2 contract tests (brief parity checklist gate).
// Source-level assertions for the shell invariants that unit tests cannot
// reach without a browser: per-thread state isolation, one breakpoint
// scale, single-pane stack, essential footer/help, visible doors.
//
// Run: node --test client/src/components/messaging/messagesShellV2.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, name), 'utf8');

test('wrong-person leak: thread, guest, and details panels are keyed per conversation', () => {
  const workspace = read('MessagingWorkspace.jsx');
  assert.ok(workspace.includes("key={JSON.stringify([userId, businessId, 'guest', selectedGuestId])}"));
  assert.ok(workspace.includes('key={JSON.stringify([userId, businessId, conversationId])}'));
  assert.ok(workspace.includes("key={JSON.stringify([userId, businessId, 'details', conversationId])}"));
});

test('wrong-person leak: composer clears and guards every per-thread state', () => {
  const composer = read('ConversationComposer.jsx');
  for (const clear of [
    'setPendingAttachments([])',
    'setAltTexts({})',
    'setCaptions({})',
    'setSafetyCheck(null)',
    'setSizeWarning(null)',
    'uploadAbortRef.current.clear()',
  ]) {
    assert.ok(composer.includes(clear), `composer must clear ${clear} on thread switch`);
  }
  assert.match(composer, /conversationIdRef\.current === uploadConversationId/);
});

test('wrong-person leak: guest draft resets when the guest changes', () => {
  const guest = read('GuestInquiryPanel.jsx');
  const reset = guest.slice(guest.indexOf('Wrong-person leak guard'));
  assert.match(reset.slice(0, 600), /setDraft\(''\)/);
  assert.match(reset.slice(0, 600), /setMessages\(\[\]\)/);
});

import { readdirSync } from 'node:fs';

test('one breakpoint scale: 640, 1024, 1280 only', () => {
  const cssFiles = readdirSync(here).filter((name) => name.endsWith('.css'));
  const allowed = new Set(['640', '1023', '1024', '1279', '1280']);
  for (const file of cssFiles) {
    const css = read(file);
    for (const match of css.matchAll(/@media \((?:max|min)-width: (\d+)px\)/g)) {
      assert.ok(allowed.has(match[1]), `${file} uses off-scale breakpoint ${match[1]}px`);
    }
  }
});

test('shell: no hero, summary pills, More drawer, bottom bar, or back FAB', () => {
  const workspace = read('MessagingWorkspace.jsx');
  const thread = read('ConversationThread.jsx');
  for (const dead of ['messages-hero', 'messages-shell-summary', 'msg-inbox-more', 'msg-inbox-foot']) {
    assert.ok(!workspace.includes(dead), `workspace must not render ${dead}`);
  }
  assert.ok(!thread.includes('msg-back-fab'), 'floating back pill deleted');
  // Messages uses the shared site footer supplied by PageShell.
  assert.match(workspace, /<PageShell>/);
  assert.ok(!workspace.includes('hideFooter'), 'messages must not suppress the site footer');
  assert.ok(!workspace.includes('MessagesListFooter'), 'messages must not render a custom footer');
  assert.match(workspace, /<InboxNavigation\s/);
});

test('list head: expand arrow persisted, mark-all-read beside search, separate doors', () => {
  const workspace = read('MessagingWorkspace.jsx');
  assert.match(workspace, /oxs:msg-filters-open:/);
  assert.match(workspace, /activeFilterCount/);
  assert.match(workspace, /unreadCount > 0 && \(/);
  assert.match(workspace, /msgShell\.searchAllMessages/);
  assert.match(workspace, /toggleSection\('advanced'\)/);
  assert.match(workspace, /MessagesStarredList/);
  assert.match(workspace, /oxs:msg-hint-seen:/);
});

test('URL-held state: search, filter, scope in params; thread keeps them', () => {
  const workspace = read('MessagingWorkspace.jsx');
  assert.match(workspace, /useSearchParams/);
  assert.match(workspace, /listSearchString\(\)/);
  assert.match(workspace, /replace: true/);
});

test('visible doors: row overflow, thread More safety, details sheet', () => {
  const list = read('ConversationList.jsx');
  const thread = read('ConversationThread.jsx');
  const workspace = read('MessagingWorkspace.jsx');
  assert.match(list, /msg-list-row-overflow/);
  assert.match(list, /onToggleStar/);
  assert.match(thread, /id: 'report', label: t\('messages\.reportMessage'\)/);
  assert.match(thread, /setReportMessage\(\{ id: latestInbound\.id/);
  assert.match(thread, /onMuteChange=\{onMuteChange\}/);
  assert.match(thread, /<ConversationActionsSheet/);
  assert.match(thread, /id: 'pin'/);
  assert.match(thread, /id: 'star'/);
  assert.match(thread, /onOpenDetails/);
  assert.match(workspace, /msg-details-pane/);
});

test('site footer: messages uses the shared regular footer', () => {
  const footer = read('../Footer.jsx');
  assert.match(footer, /<footer className="site-footer">/);
  assert.match(footer, /legalLinksForSurface\('footer'/);
  assert.match(footer, /footer\.manageCookies/);
  assert.match(footer, /footer\.chatWithSupport/);
});

test('composer: deal tools behind the plus door only', () => {
  const composer = read('ConversationComposer.jsx');
  // D-3205: one merged plus panel; deal tools and quick replies render
  // only inside it, behind the plus door.
  assert.match(composer, /plusOpen && !disabled/);
  assert.match(composer, /msg-plus-panel/);
  assert.match(composer, /jobActions\.length > 0/);
  assert.match(composer, /quickReplies\.length > 0/);
});


test('live flaws D-2409..D-2412: chronological state, one home, support, attachment retry', () => {
  const hook = readFileSync(join(here, '../../hooks/useConversationChat.js'), 'utf8');
  const thread = read('ConversationThread.jsx');
  const workspace = read('MessagingWorkspace.jsx');
  const attachments = read('MessageAttachments.jsx');
  const bubbleActions = read('MessageBubbleActions.jsx');
  const contextPanel = read('MessageContextPanel.jsx');
  const support = readFileSync(join(here, '../SupportWidget.jsx'), 'utf8');
  const css = read('MsgShellV2.css');

  assert.ok(hook.includes('sortMessagesChronologically([...page, ...prev.filter(m => keep(m.id))])'));
  assert.match(hook, /sortMessagesChronologically\(\[\.\.\.prev, \.\.\.fresh\]\)/);
  assert.match(hook, /sortMessagesChronologically\(\[\.\.\.prev, incomingMessage\]\)/);
  assert.match(thread, /ChevronDown size=\{16\}[\s\S]*messages\.jumpToLatest/);
  assert.equal((thread.match(/id: 'search', label: t\('msgActions\.searchInChat'\)/g) || []).length, 1, 'one shared thread search action');
  assert.equal((thread.match(/<ConversationSearch\b/g) || []).length, 1, 'one mounted thread search panel');
  assert.equal((thread.match(/onOpenDetails/g) || []).length, 3, 'details prop, guard, and one shared action only');
  assert.ok(!workspace.includes("oxs:msg-open-help"), 'settings support duplicate deleted; footer Help is the home');
  assert.match(workspace, /detailsOpen \? ' has-context-panel'/);
  assert.match(workspace, /selectedGuestId && detailsOpen/);
  assert.match(bubbleActions, /\['reply', 'star', 'unstar'\]/);
  assert.match(attachments, /msgMedia\.imageLoadFailed/);
  assert.match(attachments, /oxsRetry=/);
  assert.match(attachments, /onError=/);
  assert.match(contextPanel, /aiAvailable \? \([\s\S]*Calculator/);
  assert.ok(!support.includes('PROACTIVE_PATHS'), 'support proactive auto-open deleted');
  assert.ok(!support.includes('proactivePostJob'), 'support proactive message deleted');
  assert.match(thread, /<ConversationActionsSheet/);
  assert.match(read('ConversationActionsSheet.jsx'), /dialog\.showModal\(\)/);
  assert.match(read('ConversationActionsSheet.css'), /max-height:min\(94dvh,var\(--pwa-viewport-height,100dvh\)\)/);
  assert.match(read('ConversationActionsSheet.css'), /\.conversation-actions-content \{[^}]*overflow:auto/);
  assert.match(bubbleActions, /clampDetailsPopover/);
  assert.match(css, /messages-jump-latest[\s\S]*inset-inline-end: 16px/);
  assert.match(read('ConversationActionsSheet.css'), /width:100%;[\s\S]*max-width:620px/);
  assert.match(css, /msg-list-row-actions[\s\S]*background: var\(--color-surface/);
  assert.match(css, /button\[type="submit"\]:disabled[\s\S]*cursor: not-allowed/);
});

test('live review expansion D-2413..D-2416: session, search truth, feedback, overlays', () => {
  const auth = readFileSync(join(here, '../../api/auth.js'), 'utf8');
  const workspace = read('MessagingWorkspace.jsx');
  const listSearch = read('ConversationListSearch.jsx');
  const thread = read('ConversationThread.jsx');
  const hook = readFileSync(join(here, '../../hooks/useConversationChat.js'), 'utf8');
  const attachments = read('MessageAttachments.jsx');
  const translate = readFileSync(join(here, '../AutoTranslatedMessage.tsx'), 'utf8');
  const css = read('MsgShellV2.css');
  assert.match(auth, /status === 429[\s\S]*_rateLimitRetry/);
  assert.match(workspace, /conversationMatchesQuery\(conv, query\)/);
  assert.match(workspace, /searchQuery=\{query\}/);
  assert.match(listSearch, /const q = query === null \? localQ : query/);
  assert.match(listSearch, /setMessageResults\(\[\]\)/);
  assert.match(workspace, /setSelectedIds\(new Set\(\)\)[\s\S]*query, filter, sideFilter/);
  assert.match(workspace, /msgList\.unpinFailed/);
  assert.match(workspace, /msgList\.unmuteFailed/);
  assert.match(hook, /applyMessageUpdate/);
  assert.match(hook, /applyReactions/);
  assert.match(thread, /onReactionsUpdate=\{\(reactions\) => applyReactions\(msg\.id, reactions\)\}/);
  assert.match(thread, /messages\.copied/);
  assert.match(thread, /messages\.copyFailed/);
  assert.match(thread, /closeThreadOverlays/);
  assert.match(thread, /notify: setShowSettings/);
  assert.match(thread, /openThreadOverlay\('files'\)/);
  assert.match(thread, /<SharedFilesPanel/);
  assert.match(thread, /openThreadOverlay\(isBusinessConversation \? 'files' : 'gallery'\)/);
  assert.match(thread, /MSG_THREAD_PANEL_EVENTS\.quote, \(\) => \{ if \(canUseProviderTools\) openThreadOverlay\('quote'\); \}/);
  assert.match(thread, /onPartsList: \(\) => openThreadOverlay\('parts'\)/);
  assert.ok(!thread.includes('ConversationContactDrawer'), 'dead contact drawer deleted');
  assert.ok(!/setShow(QuoteShare|PartsList|PopShare|AgreementShare|PaymentRequestShare|SharedFiles|NotifyPanel|TrustPanel|Advisor|Settings|Gallery|Starred)\(true\)/.test(thread), 'no panel opener bypasses the overlay manager');
  assert.match(hook, /removeMessage/);
  assert.match(thread, /removeMessage\(messageId\);\s*toast\.success\(t\('messages\.deleted'\)\)/);
  assert.match(auth, /retryAfter > 2[\s\S]*Promise\.reject\(error\)/);
  assert.match(listSearch, /setMessageTotal\(0\);\s*setConversationTotal\(0\);\s*setFailed\(false\);/);
  assert.match(workspace, /rateLimited \? t\('messages\.rateLimitedWait'\) : t\('msgList\.bulk\.failed'\)/);
  assert.match(attachments, /msgMedia\.videoLoadFailed/);
  assert.match(translate, /messages\.translateUnavailable/);
  assert.ok(!css.includes('column-reverse'), 'column-reverse hack stays deleted');
});

test('root classes D-2464..D-2467: row truth, fetch truth, send truth, one overlay/support', () => {
  const workspace = read('MessagingWorkspace.jsx');
  const thread = read('ConversationThread.jsx');
  const composer = read('ConversationComposer.jsx');
  const gif = read('GifPicker.jsx');
  const footer = read('../Footer.jsx');
  const settings = read('MessageSettingsPanel.jsx');
  const hook = readFileSync(join(here, '../../hooks/useConversationChat.js'), 'utf8');
  const outbox = read('OutboxQueue.js');
  const reactions = readFileSync(join(here, '../MessageReactions.tsx'), 'utf8');
  const app = readFileSync(join(here, '../../App.jsx'), 'utf8');
  const listController = readFileSync(join(here, '../../../../server/controllers/messageListController.js'), 'utf8');
  const controller = readFileSync(join(here, '../../../../server/controllers/messageController.js'), 'utf8');

  // D-2464 one row truth: archived and guest rows carry flags, the
  // mutation response names the toast, other sessions reconcile.
  assert.match(controller, /'guest-' \|\| g\.id::text\) AS is_pinned/);
  assert.ok((controller.match(/AS is_pinned/g) || []).length >= 3, 'active, guest, archived rows carry is_pinned');
  assert.match(listController, /conversation:list_flag_updated/);
  assert.match(workspace, /setArchivedConversations\(apply\)/);
  assert.match(workspace, /const confirmed = typeof data\?\.pinned === 'boolean'/);
  assert.match(workspace, /typeof data\?\.muted !== 'boolean' \|\| data\.muted !== next/);
  assert.match(workspace, /patchConversation\(id, \{ is_muted: data\.muted \}\)/);
  assert.match(workspace, /socket\.on\('conversation:list_flag_updated'/);

  // D-2465 fetch truth: latest wins, URL re-drives list state.
  assert.match(workspace, /convFetchSeqRef/);
  assert.match(workspace, /archivedFetchSeqRef/);
  assert.ok(!workspace.includes('if (archivedLoading) return;'), 'archived refresh is not dropped by the loading guard');
  assert.match(workspace, /searchParams\.get\('q'\)/);

  // D-2466 send truth: outbox keeps payload, flush slots are correct,
  // failures name the wait, broken GIF tiles leave, uploads all abort.
  assert.match(outbox, /metadata: metadata \|\| null/);
  assert.match(hook, /entry\.metadata \|\| null,[\s\S]*entry\.replyToMessageId/);
  assert.match(hook, /messages\.sendFailedRetry/);
  assert.match(hook, /status === 429[\s\S]*messages\.rateLimitedWait/);
  assert.match(gif, /brokenIds/);
  assert.match(gif, /onError=/);
  assert.match(composer, /uploadAbortRef = useRef\(new Set\(\)\)/);

  // D-2467 one overlay and support home, settings rollback, reactions
  // on tokens with button semantics.
  assert.ok(!/setShow(QuoteSchedule|HeaderPay|CreditRefund|ThreadSearch)\(true\)/.test(thread), 'no overlay opener bypasses the manager');
  assert.match(thread, /openThreadOverlay\('search'\)/);
  // D-3122: messages suppression lives in the one shared predicate.
  assert.match(app, /isSupportWidgetSuppressedPath\(pathname\)/);
  const gate = readFileSync(join(here, '../supportWidgetState.js'), 'utf8');
  assert.match(gate, /messages\|helper\\\/messages/);
  assert.match(footer, /className="site-footer"/);
  assert.match(settings, /const confirmed = parse\(data\)/);
  assert.match(settings, /if \(active.current\) setError\(true\)/);
  assert.doesNotMatch(settings, /setValue\(patch\)/);
  assert.match(reactions, /msg-reaction-chip/);
  assert.ok(!reactions.includes('bg-gray-'), 'reactions carry no hardcoded gray surface');
});

test('own-bubble colors: exactly one normal-path rule, in the shared shell stylesheet', () => {
  // Live check 2026-12-24: five competing .messages-bubble.mine color
  // rules across four stylesheets made the rendered bubble depend on
  // import order and cache state (dark-on-dark in light mode). The one
  // surviving rule lives in SharedMessengerShell.css; the high-contrast
  // display variant in MsgA11y.css / the inbox a11y block is deliberate
  // and stays.
  const files = ['MessagesInbox.css', 'MsgShellV2.css', 'SharedMessengerShell.css', 'MsgThread.css'];
  const pageCss = readFileSync(join(here, '../../pages/MessagesPage.css'), 'utf8');
  const rulePattern = /\.messages-bubble\.mine\s*\{[^}]*background:/g;
  let total = 0;
  for (const name of files) {
    const css = read(name).replace(/\/\*[\s\S]*?\*\//g, '');
    const matches = [...css.matchAll(rulePattern)]
      .filter((m) => !css.slice(Math.max(0, m.index - 120), m.index).includes('msg-a11y-high-contrast'));
    total += matches.length;
    if (name !== 'SharedMessengerShell.css') {
      assert.equal(matches.length, 0, `${name} must not define own-bubble colors`);
    }
  }
  const pageMatches = [...pageCss.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(rulePattern)];
  assert.equal(pageMatches.length, 0, 'MessagesPage.css must not define own-bubble colors');
  assert.equal(total, 1, 'exactly one normal-path own-bubble rule survives');
  const shell = read('SharedMessengerShell.css');
  assert.match(shell, /\.messages-bubble\.mine\s*\{\s*background: var\(--msg-own-bubble-bg, #1c2638\);\s*color: var\(--msg-own-bubble-ink, #fff\);/);
  assert.match(shell, /html:not\(\.dark\) \.messages-thread--actions-v2,\s*html:not\(\.dark\) \.messages-guest-card--live \{[\s\S]*--msg-own-bubble-bg: #ffede2;[\s\S]*--msg-own-bubble-ink: #602500;[\s\S]*--msg-incoming-bubble-bg: #eaf0f5;/);
});

test('guest panel obeys the thread-pane height contract so the composer stays visible', () => {
  // Live check 2026-12-25: on the guest thread the composer sat below
  // the fold while the regular thread showed it pinned. The guest
  // panel lacked the min-height: 0 flex contract .messages-thread
  // carries, so it could not shrink below its content height and the
  // pane overflowed. The panel must carry the contract and the
  // message list must be the flexible scroller, with no fixed
  // max-height cap fighting the flex sizing.
  const pageCss = readFileSync(join(here, '../../pages/MessagesPage.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  const panel = pageCss.match(/\.messages-guest-panel\s*\{[^}]*\}/)?.[0] || '';
  assert.match(panel, /min-height:\s*0/, 'guest panel must set min-height: 0');
  assert.match(panel, /flex:\s*1 1 auto/, 'guest panel must flex like .messages-thread');
  // The message list is a child of the live CARD, not of the panel:
  // the card is the flex column that fills the panel. The first
  // version of this fix targeted panel children and the composer
  // stayed below the fold (live check 2026-12-25, second pass).
  const card = pageCss.match(/\.messages-guest-panel > \.messages-guest-card\s*\{[^}]*\}/)?.[0] || '';
  assert.match(card, /display:\s*flex/, 'guest card must be a flex column');
  assert.match(card, /min-height:\s*0/, 'guest card must be allowed to shrink to the panel');
  const threadRule = pageCss.match(/\.messages-guest-card \.messages-guest-thread\s*\{[^}]*\}/)?.[0] || '';
  assert.match(threadRule, /flex:\s*1 1 auto/, 'guest message list must flex to the remaining card height');
  assert.match(threadRule, /min-height:\s*0/, 'guest message list must be allowed to shrink and scroll');
  const baseThread = pageCss.match(/\.messages-guest-thread\s*\{[^}]*\}/)?.[0] || '';
  assert.ok(!/max-height:/.test(baseThread), 'guest message list must not carry a fixed max-height cap');
});

test('workspace sizing is flex-driven, never a fixed calc against an assumed navbar height', () => {
  // Live check 2026-12-25 (third pass on the guest composer): the
  // card contract was right but the workspace itself was sized with
  // height: calc(100dvh - 3.75rem), assuming a 60px navbar. Where the
  // real chrome above the workspace was taller, the workspace ran
  // past the fold and the composer with it. The page is exactly the
  // viewport and the flex column leaves the workspace whatever space
  // the shell actually gives it.
  const shell = read('MsgShellV2.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const page = shell.match(/\.ox-page:has\(\> \.ox-main > \.messages-page\.workspace\)\s*\{[^}]*\}/)?.[0] || '';
  assert.match(page, /height:\s*100dvh/, 'messages page must be exactly the viewport height');
  const main = shell.match(/\.ox-main:has\(\> \.messages-page\.workspace\)\s*\{[^}]*\}/)?.[0] || '';
  assert.match(main, /flex:\s*1 1 auto/, 'ox-main must flex to the leftover page height');
  const workspaceRule = shell.match(/\.ox-main > \.messages-page\.workspace\s*\{[^}]*\}/)?.[0] || '';
  assert.match(workspaceRule, /flex:\s*1 1 auto/, 'workspace must flex to the leftover main height');
  assert.ok(!/^\s*height:/m.test(workspaceRule), 'workspace must not carry a fixed height calc');
});

test('guest thread matches the reference picture: avatar header, slim info bar, themed actions', () => {
  // Emile's reference picture, 2026-12-25: avatar + name + Guest ·
  // Live in-app, an Email action, pin/star in the overflow menu, and
  // one slim bar (email · job · Show guest info & actions) that
  // collapses every piece of reference material and remembers it.
  const panel = read('GuestInquiryPanel.jsx');
  assert.match(panel, /messages-guest-thread-head/);
  assert.match(panel, /messages-guest-avatar/);
  assert.match(panel, /messages\.guestLiveInApp/);
  assert.match(panel, /messages-guest-infobar/);
  assert.match(panel, /messages\.guestShowInfo/);
  assert.match(panel, /messages\.guestHideInfo/);
  assert.match(panel, /messages\.guestActiveJob/);
  assert.match(panel, /messages\.guestMoreActions/);
  assert.match(panel, /oxs:msg-guest-header-collapsed/);
  assert.match(panel, /messages-guest-scroll/);
  assert.match(panel, /month: 'long'/, 'guest date separators use the full month name, as in the picture');
  const pageCss = readFileSync(join(here, '../../pages/MessagesPage.css'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(pageCss, /\.messages-guest-card \.messages-guest-live-hint\s*\{[^}]*color:\s*rgb\(52 211 153\)/, 'the live hint keeps its green against the card paragraph color');
  assert.match(pageCss, /\.messages-guest-card \.messages-bubble \.messages-guest-bubble-body\s*\{[^}]*color:\s*inherit/, 'bubble body must outrank the card paragraph colors and inherit the bubble color in both themes');
  assert.doesNotMatch(pageCss, /\.messages-guest-card p[\s,{]/, 'no card-wide paragraph color: it kept overriding the hint, the send error, and the bubble body (three live catches)');
  const actionBtn = pageCss.match(/\.messages-guest-action-btn\s*\{[^}]*\}/)?.[0] || '';
  assert.match(actionBtn, /color:\s*var\(--messenger-text\)/, 'guest header actions must use the theme text color, never the pale dark-first style');
  const live = pageCss.match(/\.messages-guest-card--live\s*\{[^}]*\}/)?.[0] || '';
  assert.match(live, /background:\s*transparent/, 'live guest thread is the pane surface, not a card');
  const scrollBase = pageCss.match(/\.messages-guest-card > \.messages-guest-scroll\s*\{[^}]*\}/)?.[0] || '';
  assert.match(scrollBase, /display:\s*contents/, 'desktop scroll wrapper must be transparent to the card flex layout');
  const mobile = pageCss.slice(pageCss.indexOf('@media (max-width: 1023px)', pageCss.indexOf('.messages-guest-send-error')));
  assert.match(mobile, /\.messages-guest-card > \.messages-guest-scroll\s*\{[^}]*display:\s*flex/, 'mobile scroll wrapper must become the scroll region');
  assert.match(mobile, /overflow-y:\s*auto/, 'mobile scroll region must scroll');
});

test('no-job hero collapses to a slim bar and remembers it', () => {
  // Emile, 2026-12-25: "Users should be able to collapse this text."
  const hero = read('ThreadHero.jsx');
  assert.match(hero, /msg-thread-hero__toggle/);
  assert.match(hero, /oxs:msg-nojob-hero-collapsed/);
  assert.match(hero, /getItem\(NO_JOB_HERO_COLLAPSED_KEY\) !== '0'/);
  assert.match(hero, /!noJobCollapsed && noJob\.canSendQuote/);
  assert.match(hero, /msgMoney\.hero\.collapse/);
  assert.match(hero, /msgMoney\.hero\.expand/);
  const money = read('MsgMoney.css');
  assert.match(money, /\.msg-thread-hero--no-job\.is-collapsed/);
});

test('collapsed rail is an icon strip: every entry has an icon, count rides as a badge', () => {
  // Emile, 2026-12-25: the collapsed rail showed just numbers. Two
  // causes: scope and more-filter entries carried no icon (all fell
  // back to one generic Filter funnel), and the count pill, laid out
  // as a flex sibling in the narrow strip, crowded the icon out.
  const nav = readFileSync(join(here, 'InboxNavigation.jsx'), 'utf8');
  for (const icon of ['Layers', 'User', 'Wrench', 'UserPlus', 'CalendarCheck', 'Pin', 'Star', 'VolumeX', 'Building2', 'Reply']) {
    assert.match(nav, new RegExp(`icon: ${icon}\\b`), `a rail entry must use the ${icon} icon`);
  }
  const inboxCss = read('MessagesInbox.css');
  assert.match(
    inboxCss,
    /\.msg-filter-rail:not\(\.is-expanded\):not\(\.is-mobile-open\) \.msg-filter-rail-count \{[^}]*position: absolute/,
    'collapsed count must ride as a corner badge, not a flex sibling',
  );
  assert.match(
    inboxCss,
    /\.msg-filter-rail-count\.is-zero \{ display: none; \}/,
    'zero counts hide on the collapsed strip',
  );
});

test('per-message actions live in one context menu, never a text row under the bubble', () => {
  const thread = read('ConversationThread.jsx');
  const menu = read('MessageContextMenu.jsx');
  const readAloud = read('ReadAloudButton.jsx');

  // The old always-visible row and the standalone read-aloud row are gone
  // from the signed-in thread (MessageBubbleActions survives only as the
  // helper-profile dock's chrome).
  assert.ok(!thread.includes('<MessageBubbleActions'), 'thread must not render the text action row');
  assert.ok(!thread.includes('<ReadAloudButton'), 'thread must not render a standalone read-aloud row');
  assert.match(thread, /<MessageContextMenu/);

  // Three doors into the same menu: overflow button, right-click, long-press.
  assert.match(thread, /messages-bubble-menu-btn/);
  assert.match(thread, /onContextMenu=/);
  assert.match(thread, /startLongPress\(msg\.id/);
  assert.match(thread, /touchMenuOpenTimerRef/);
  assert.match(thread, /clearTouchMenuOpenTimer/);
  assert.match(thread, /onTouchMove=/);

  // The menu offers only model-approved actions and renders through a
  // portal so the scroll container cannot clip it.
  assert.match(menu, /buildMessageActionItems/);
  assert.match(menu, /createPortal/);
  assert.match(menu, /role="menu"/);
  assert.match(menu, /role="menuitem"/);

  // Read aloud runs through the shared controller so speech survives the
  // menu closing, and the thread stops it on unmount.
  assert.match(readAloud, /readAloudController/);
  assert.match(thread, /stopReadAloud\(\)/);

  // Compact meta: sent and delivered are check icons, not text.
  assert.match(thread, /<Check size=\{13\}/);
  assert.match(thread, /<CheckCheck size=\{13\}/);
});

test('inbox workspace height is flex-driven on every breakpoint', () => {
  const inbox = read('MessagesInbox.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(inbox, /messages-workspace\s*\{[^}]*height:\s*calc\(100dvh/);
});

test('thread scroll stays inside the message list, not the page', () => {
  const chat = readFileSync(
    join(here, '../../hooks/useConversationChat.js'),
    'utf8',
  );
  assert.match(chat, /scrollThreadToEnd/);
  assert.doesNotMatch(chat, /messagesEndRef\.current\?\.scrollIntoView/);
});

test('mobile thread: one-row sheet composer, no footer or persona bar under an open thread, focus settles at latest', () => {
  const thread = read('ConversationThread.jsx');
  const sheet = read('MobileComposerSheet.jsx');
  const mobileCss = read('MsgMobile.css');
  const persona = readFileSync(join(here, '../PersonaActions.jsx'), 'utf8');

  // The sheet's tools live inside the input row's form, before the textarea.
  const formStart = sheet.indexOf('msg-mobile-sheet-row');
  const barInForm = sheet.indexOf('msg-mobile-action-bar', formStart);
  const textareaInForm = sheet.indexOf('<textarea', formStart);
  assert.ok(barInForm > formStart && barInForm < textareaInForm, 'action bar must sit inside the sheet form before the textarea');
  assert.match(mobileCss, /\.msg-mobile-sheet \.msg-mobile-action-bar \{[^}]*border-top: none/);

  // The persona mobile bar yields the messages routes entirely.
  assert.match(persona, /'\/messages', '\/helper\/messages'/);

  // Composer focus and keyboard opening settle the thread at the latest
  // message.
  assert.match(thread, /addEventListener\('focusin', onFocusIn\)/);
  assert.match(thread, /composerFocused/);
  assert.match(thread, /keyboardOpen && !wasKeyboardOpen/);
});

test('context menu Escape closes only the menu, never the thread', () => {
  const menu = read('MessageContextMenu.jsx');
  // The workspace thread handler closes the thread on Escape; the menu
  // must intercept in the capture phase and stop the event.
  assert.match(menu, /window\.addEventListener\('keydown', onKey, true\)/);
  assert.match(menu, /event\.stopPropagation\(\)/);
});
