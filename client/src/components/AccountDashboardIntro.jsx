import { createContext, useContext } from 'react';

// Role dashboards own their chrome. The dispatcher supplies a single optional
// body slot for the existing workspace notice and offer card (never above the
// navigation). Direct specialized routes outside /dashboard get no slot.
const AccountDashboardIntroContext = createContext(null);

export function AccountDashboardIntroProvider({ value, children }) {
  return <AccountDashboardIntroContext.Provider value={value}>{children}</AccountDashboardIntroContext.Provider>;
}

export function AccountDashboardIntro() {
  const intro = useContext(AccountDashboardIntroContext);
  return intro ? <div className="ox-dashboard-intro">{intro}</div> : null;
}
