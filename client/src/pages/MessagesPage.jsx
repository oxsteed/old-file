import { useAuth } from '../context/AuthContext';
import MessagingWorkspace from '../components/messaging/MessagingWorkspace';
import './MessagesDynamic.css';

export default function MessagesPage() {
  // Every standalone inbox URL keeps the same call owner. Changing the
  // signed-in account must discard the entire workspace, including media.
  const { user } = useAuth();
  return <MessagingWorkspace key={user?.id} role="auto" />;
}
