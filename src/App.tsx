/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { DashboardView } from './components/dashboard/DashboardView';
import { Footer } from './components/layout/Footer';
import { Navbar } from './components/layout/Navbar';
import { PrivacyScopeModal } from './components/modals/PrivacyScopeModal';
import { ResumeAnonymizationWorkspace } from './components/workspaces/ResumeAnonymizationWorkspace';
import { ScreeningCriteriaAuditorWorkspace } from './components/workspaces/ScreeningCriteriaAuditorWorkspace';
import { WorkspaceView } from './types/navigation';

function getViewFromHash(): WorkspaceView {
  const hash = window.location.hash.replace('#', '');
  if (hash === 'anonymize' || hash === 'auditor' || hash === 'dashboard') {
    return hash;
  }
  return 'dashboard';
}

export default function App() {
  const [activeView, setActiveView] = useState<WorkspaceView>(() =>
    getViewFromHash()
  );
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);

  useEffect(() => {
    const handleHashChange = () => {
      setActiveView(getViewFromHash());
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  const handleNavigate = (view: WorkspaceView) => {
    setActiveView(view);
    const targetHash = view === 'dashboard' ? '#dashboard' : `#${view}`;
    if (window.location.hash !== targetHash) {
      window.location.hash = targetHash;
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#EFEFF4] text-[#2E2C39]">
      <Navbar
        activeView={activeView}
        onNavigate={handleNavigate}
        onOpenPrivacyModal={() => setIsPrivacyModalOpen(true)}
      />

      <main className="flex-1">
        {activeView === 'dashboard' && (
          <DashboardView onNavigate={handleNavigate} />
        )}
        {activeView === 'anonymize' && (
          <ResumeAnonymizationWorkspace onNavigate={handleNavigate} />
        )}
        {activeView === 'auditor' && (
          <ScreeningCriteriaAuditorWorkspace onNavigate={handleNavigate} />
        )}
      </main>

      <Footer />

      <PrivacyScopeModal
        isOpen={isPrivacyModalOpen}
        onClose={() => setIsPrivacyModalOpen(false)}
      />
    </div>
  );
}
