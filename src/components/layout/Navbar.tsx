import { useState } from 'react';
import { Info, Menu, X } from 'lucide-react';
import { NAV_ITEMS, WorkspaceView } from '../../types/navigation';

interface NavbarProps {
  activeView: WorkspaceView;
  onNavigate: (view: WorkspaceView) => void;
  onOpenPrivacyModal: () => void;
}

export function Navbar({
  activeView,
  onNavigate,
  onOpenPrivacyModal,
}: NavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleSelectView = (view: WorkspaceView) => {
    onNavigate(view);
    setMobileMenuOpen(false);
  };

  return (
    <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#D5CEEC]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-4 sm:gap-8 min-h-16 py-2.5">
          {/* Brand Zone */}
          <button
            type="button"
            onClick={() => handleSelectView('dashboard')}
            className="text-left group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39] rounded-lg px-1.5 py-1 -ml-1.5 shrink-0"
            aria-label="Bridget — Return to Dashboard"
          >
            <span className="block font-display text-xl font-bold tracking-tight text-[#2E2C39] group-hover:opacity-80 transition-opacity whitespace-nowrap">
              Bridget
            </span>
            <span className="hidden sm:block text-xs text-[#2E2C39]/75 whitespace-nowrap">
              Gender Bias Auditor for Applicant Screening
            </span>
          </button>

          {/* Desktop Navigation Links */}
          <nav
            aria-label="Primary Navigation"
            className="hidden lg:flex items-center gap-6 lg:gap-8"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectView(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`relative py-2 text-sm whitespace-nowrap shrink-0 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39] rounded-md px-1 ${
                    isActive
                      ? 'font-semibold text-[#2E2C39]'
                      : 'font-medium text-[#2E2C39]/75 hover:text-[#2E2C39]'
                  }`}
                >
                  {item.label}
                  {isActive && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-1 -bottom-[11px] h-[3px] bg-[#AFA3D6] rounded-t-sm"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Action Zone + Mobile Menu Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenPrivacyModal}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-[#2E2C39] bg-[#EFEFF4] hover:bg-[#D5CEEC] active:bg-[#AFA3D6] border border-[#D5CEEC] rounded-lg transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
            >
              <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Privacy &amp; Scope</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-controls="mobile-primary-nav"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-[#D5CEEC] bg-[#FFFFFF] text-[#2E2C39] hover:bg-[#EFEFF4] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39]"
            >
              {mobileMenuOpen ? (
                <X className="w-5 h-5" aria-hidden="true" />
              ) : (
                <Menu className="w-5 h-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Navigation Drawer */}
        {mobileMenuOpen && (
          <nav
            id="mobile-primary-nav"
            aria-label="Mobile Navigation"
            className="lg:hidden border-t border-[#D5CEEC] py-3 space-y-1"
          >
            <p className="sm:hidden px-3 pb-2 text-xs text-[#2E2C39]/75">
              Gender Bias Auditor for Applicant Screening
            </p>
            {NAV_ITEMS.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectView(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full text-left px-3 py-2.5 rounded-lg text-sm transition-colors flex items-center justify-between focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2E2C39] ${
                    isActive
                      ? 'bg-[#D5CEEC] font-semibold text-[#2E2C39]'
                      : 'font-medium text-[#2E2C39]/80 hover:bg-[#EFEFF4] hover:text-[#2E2C39]'
                  }`}
                >
                  <span>{item.label}</span>
                  {isActive && (
                    <span className="text-xs font-medium text-[#2E2C39]/80">
                      Current
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        )}
      </div>
    </header>
  );
}
