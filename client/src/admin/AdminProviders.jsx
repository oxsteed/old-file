import { HelmetProvider } from 'react-helmet-async';
import { Toaster } from 'react-hot-toast';
import { AuthProvider } from '../context/AuthContext';
import { LanguageProvider } from '../context/LanguageContext';
import { ThemeProvider } from '../context/ThemeContext';
import { CookieConsentProvider } from '../context/CookieConsentContext';
import CookieConsent from '../components/CookieConsent';
import StepUpHost from '../components/stepup/StepUpHost';

export default function AdminProviders({ children }) {
  return (
    <HelmetProvider>
      <LanguageProvider>
        <ThemeProvider>
          <CookieConsentProvider>
            <AuthProvider>
              {children}
              <StepUpHost />
              <CookieConsent />
              <Toaster position="top-right" toastOptions={{ duration: 4000 }} />
            </AuthProvider>
          </CookieConsentProvider>
        </ThemeProvider>
      </LanguageProvider>
    </HelmetProvider>
  );
}
