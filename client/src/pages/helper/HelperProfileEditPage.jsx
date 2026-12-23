import { useTranslation } from 'react-i18next';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import PageMeta from '../../components/PageMeta';
import EditProfileTab from '../../components/EditProfileTab';

// Standalone helper profile editor at /helper/profile/edit. The
// recommendation engine links here ("Complete your profile" nudge); before
// this page the URL 404d and the only editor was the Edit profile tab
// inside HelperDashboard. Both surfaces render the same EditProfileTab,
// so the profile data and save behavior are identical.
export default function HelperProfileEditPage() {
  const { t } = useTranslation();
  return (
    <div className="min-h-screen flex flex-col bg-surf-gray-950">
      <PageMeta title={t('helperProfileEdit.title')} noIndex />
      <Navbar />
      <main className="flex-1 max-w-[1180px] mx-auto w-full px-4 py-8">
        <EditProfileTab />
      </main>
      <Footer />
    </div>
  );
}
