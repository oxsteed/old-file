import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { resolveAiAvailable, resolveStatusLine } from './helperChatV2.js';
import { useCapabilities } from '../../../hooks/useCapabilities.js';
import MessengerLauncher from './MessengerLauncher.jsx';
import MessengerDock, { MessengerInviteCard } from './MessengerDock.jsx';
import MessengerGuestGate from './MessengerGuestGate.jsx';
import ChatPanel from './ChatPanel';
import {
  clearGuestVerifiedSession,
  getMessengerPhaseWithVerification,
  readGuestContact,
  readGuestVerifiedSession,
} from './messengerDockState.js';

/**
 * Shared public-profile messenger: one open state drives header CTA,
 * floating launcher, and the desktop/mobile dock.
 */
export default function PublicProfileMessenger({
  open,
  onOpen,
  onClose,
  session,
  helperName,
  helperId,
  businessId = null,
  avatarUrl,
  avatarShape = 'round',
  isGuest = false,
  allowLiveChat = true,
  allowGuestContact = true,
  destination,
  onDestinationChange,
  entityKind = 'helper',
  launcherBottomOffset = undefined,
  showLauncher = true,
  showInviteCard = false,
  subtitle = '',
  aiAvailable = undefined,
  jobContext = null,
  trustStats = null,
  verified = false,
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [guestContactSaved, setGuestContactSaved] = useState(false);
  const [guestVerified, setGuestVerified] = useState(false);
  const [otpPending, setOtpPending] = useState(false);
  const [hasOpened, setHasOpened] = useState(false);
  const [openConversationId, setOpenConversationId] = useState(null);
  const handleConversationIdChange = useCallback((conversationId) => {
    setOpenConversationId(conversationId || null);
  }, []);
  const savedGuestContact = isGuest ? readGuestContact(helperId, businessId) : null;

  useEffect(() => {
    if (open) setHasOpened(true);
  }, [open]);

  useEffect(() => {
    if (!isGuest) {
      setGuestContactSaved(true);
      setGuestVerified(true);
      setOtpPending(false);
      return;
    }
    const saved = readGuestContact(helperId, businessId);
    const verified = readGuestVerifiedSession(helperId, businessId);
    setGuestContactSaved(Boolean(saved));
    setGuestVerified(Boolean(verified));
    setOtpPending(Boolean(saved) && !verified);
  }, [isGuest, helperId, businessId, open]);

  const phase = useMemo(
    () =>
      getMessengerPhaseWithVerification({
        dockOpen: open,
        isAuthenticated: !isGuest,
        guestContactSaved,
        guestVerified,
        allowGuestContact,
        otpPending,
      }),
    [open, isGuest, guestContactSaved, guestVerified, allowGuestContact, otpPending],
  );

  const handleGuestContinue = useCallback(() => {
    setGuestContactSaved(true);
    setOtpPending(true);
  }, []);

  const handleGuestVerified = useCallback(() => {
    setGuestVerified(true);
    setOtpPending(false);
    setGuestContactSaved(true);
  }, []);

  const handleGuestSessionExpired = useCallback(() => {
    clearGuestVerifiedSession(helperId, businessId);
    setGuestVerified(false);
    setOtpPending(true);
    setGuestContactSaved(true);
  }, [helperId, businessId]);

  // Own the expiry at the dock level as well as the live socket. Closing
  // the dock disconnects the socket; expiry must still reopen the gate.
  useEffect(() => {
    if (!isGuest || !guestVerified) return undefined;
    const current = readGuestVerifiedSession(helperId, businessId);
    if (!current) {
      handleGuestSessionExpired();
      return undefined;
    }
    if (!current.expiresAt) return undefined;
    const timer = window.setTimeout(handleGuestSessionExpired, Math.max(0, current.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [isGuest, guestVerified, helperId, businessId, handleGuestSessionExpired]);

  const { isAvailable: capabilityAvailable } = useCapabilities();
  const aiIsAvailable = capabilityAvailable('aiSupport') && resolveAiAvailable({ aiAvailable, session });
  const statusLine = resolveStatusLine({
    helperStatus: session?.helperStatus,
    aiAvailable: aiIsAvailable,
  });
  const statusSubtitle = subtitle || t(
    statusLine === 'online'
      ? 'helperProfile.messenger.v2StatusOnline'
      : statusLine === 'assistant'
        ? 'helperProfile.messenger.v2StatusAssistant'
        : statusLine === 'offline'
          ? 'helperProfile.messenger.v2StatusOffline'
          : 'helperProfile.messenger.v2StatusMessage',
  );
  const disclaimer = (
    <p className="messenger-dock__disclaimer">
      {entityKind === 'business'
        ? t('helperProfile.messenger.disclaimerBusiness')
        : t(aiIsAvailable
            ? 'helperProfile.messenger.v2AssistantFooter'
            : 'helperProfile.messenger.v2ProtectionFooter', { name: helperName })}
    </p>
  );

  const showGate = open && (phase === 'guest_gate' || phase === 'guest_otp');
  const showThread = hasOpened && !showGate && (!isGuest || guestVerified || !allowGuestContact);

  return (
    <>
      {showInviteCard ? (
        <MessengerInviteCard displayName={helperName} onOpen={onOpen} />
      ) : null}

      {showLauncher ? (
        <MessengerLauncher
          open={open}
          onOpen={onOpen}
          displayName={helperName}
          avatarUrl={avatarUrl}
          avatarShape={avatarShape}
          bottomOffset={launcherBottomOffset}
        />
      ) : null}

      <MessengerDock
        open={open}
        onClose={onClose}
        displayName={helperName}
        subtitle={statusSubtitle}
        presence={session?.helperStatus === 'live' ? 'online' : null}
        verified={verified}
        trustStats={trustStats}
        onOpenFullPage={isGuest ? undefined : () => {
          onClose?.();
          // D-2372: land on this conversation, not the inbox list.
          navigate(openConversationId ? `/messages/${openConversationId}` : '/messages');
        }}
        avatarUrl={avatarUrl}
        avatarShape={avatarShape}
        footer={showThread ? disclaimer : null}
      >
        {showGate ? (
          <MessengerGuestGate
            key={JSON.stringify([helperId, businessId])}
            displayName={helperName}
            helperId={helperId}
            businessId={businessId}
            initialName={savedGuestContact?.name || ''}
            initialEmail={savedGuestContact?.email || ''}
            onContinue={handleGuestContinue}
            onVerified={handleGuestVerified}
            entityKind={entityKind}
          />
        ) : null}
        {showThread ? (
          <ChatPanel
            key={JSON.stringify([helperId, businessId, isGuest ? `guest-${guestVerified ? 'verified' : guestContactSaved ? 'otp' : 'pending'}` : 'auth'])}
            session={session}
            helperName={helperName}
            helperId={helperId}
            businessId={businessId}
            isGuest={isGuest}
            allowLiveChat={allowLiveChat}
            variant="dock"
            onClose={onClose}
            dockOpen={open}
            className="chat-panel--dock h-full overflow-hidden flex flex-col"
            destination={destination}
            onDestinationChange={onDestinationChange}
            onGuestSessionExpired={handleGuestSessionExpired}
            onConversationIdChange={handleConversationIdChange}
            aiAvailable={aiAvailable}
            jobContext={jobContext}
          />
        ) : null}
      </MessengerDock>
    </>
  );
}

export { MessengerInviteCard };
