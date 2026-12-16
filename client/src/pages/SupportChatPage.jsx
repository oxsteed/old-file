import SupportWidget from '../components/SupportWidget';

// Item 12: full-page support chat at /support/chat. This is the same
// conversation as the floating panel, not a second chat: SupportWidget's
// page variant reads and writes the same per-user history and server
// thread, carries the unsent draft in route state, and escalates to a
// specialist with the transcript attached. The page owns the viewport
// (centered column on desktop, full width on mobile) and exits through
// its back control, so it renders without the site navbar and footer.
export default function SupportChatPage() {
  return (
    <main>
      <SupportWidget variant="page" />
    </main>
  );
}
