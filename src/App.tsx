/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Header } from './components/public/Header';
import { Hero } from './components/public/Hero';
import { Overview } from './components/public/Overview';
import { HowItWorks } from './components/public/HowItWorks';
import { Benefits } from './components/public/Benefits';
import { Faq } from './components/public/Faq';
import { ApplicationForm } from './components/public/ApplicationForm';
import { Footer } from './components/public/Footer';
import { LoginModal } from './components/auth/LoginModal';
import { StatusLookupModal } from './components/public/StatusLookupModal';
import { LegalModal } from './components/public/LegalModals';
import { ClientInquiryModal } from './components/public/ClientInquiryModal';
import { AffiliatePortal } from './components/portal/AffiliatePortal';
import { ClientPortal } from './components/portal/ClientPortal';
import { AdminPortal } from './components/admin/AdminPortal';
import { api } from './lib/api';

function getEffectiveUserRoles(user: { role?: string; roles?: string[] } | null) {
  return Array.from(new Set([...(user?.roles || []), ...(user?.role ? [user.role] : [])]));
}

function AppContent() {
  const { user, isAuthenticated } = useAuth();

  // Modals state
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [isStatusLookupOpen, setIsStatusLookupOpen] = useState(false);
  const [isInquiryOpen, setIsInquiryOpen] = useState(false);
  const [legalModalType, setLegalModalType] = useState<'terms' | 'privacy' | null>(null);
  const [isPortalOpen, setIsPortalOpen] = useState(false);
  const [portalChoiceOpen, setPortalChoiceOpen] = useState(false);
  const [activePortalRole, setActivePortalRole] = useState<'admin' | 'client' | 'affiliate' | null>(null);

  // Referral tracking state
  const [referredByCode, setReferredByCode] = useState<string | null>(null);

  // Check URL for ?ref=... parameter
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const refParam = params.get('ref');

    if (refParam) {
      const cleanRef = refParam.trim().toUpperCase();
      setReferredByCode(cleanRef);
      // Track referral click in backend
      api.trackReferralClick(cleanRef, document.referrer)
        .then((res) => {
          console.log(`[R3 Referral] Tracked attribution for code: ${res.referralCode} (Unique: ${res.isUnique})`);
        })
        .catch((err) => {
          console.warn('[R3 Referral] Referral code invalid or inactive:', err.message);
        });
    }

    // Direct /client-portal route, activation link, or KYC verification deep link handling
    const isClientPortalPath = window.location.pathname === '/client-portal';
    const isActivation = params.get('mode') === 'activate' || params.get('action') === 'activate';
    const isKycLink = params.get('section') === 'verification' || params.get('next') === 'verification';

    if (isKycLink) {
      try {
        sessionStorage.setItem('r3_portal_target_tab', 'identity_verification');
      } catch {
        // ignore storage errors
      }
    }

    if (isActivation || isClientPortalPath || isKycLink) {
      if (isAuthenticated) {
        setIsPortalOpen(true);
      } else {
        setIsLoginOpen(true);
      }
    }
  }, [isAuthenticated]);

  const handleOpenPortal = () => {
    const roles = getEffectiveUserRoles(user);
    const administrativeRoles = ['super_admin', 'affiliate_manager', 'finance_manager', 'compliance_officer'];
    const hasAdministrativeAccess = roles.some(role => administrativeRoles.includes(role));

    // Staff accounts must always enter the protected administration console,
    // even when the same account also has client or affiliate memberships.
    if (hasAdministrativeAccess) {
      setActivePortalRole('admin');
      setPortalChoiceOpen(false);
      setIsPortalOpen(true);
      return;
    }

    if (roles.includes('client') && roles.includes('affiliate')) {
      setPortalChoiceOpen(true);
      return;
    }

    setActivePortalRole(roles.includes('affiliate') ? 'affiliate' : 'client');
    setIsPortalOpen(true);
  };

  const openSelectedPortal = (role: 'client' | 'affiliate') => {
    setActivePortalRole(role);
    setPortalChoiceOpen(false);
    setIsPortalOpen(true);
  };

  const scrollToApply = () => {
    const el = document.getElementById('apply');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#0A192F] flex flex-col font-sans selection:bg-[#D4AF37]/20 selection:text-[#0A192F]">
      {/* Public Header */}
      <Header
        onOpenLogin={() => setIsLoginOpen(true)}
        onOpenStatusLookup={() => setIsStatusLookupOpen(true)}
        onOpenPortal={handleOpenPortal}
        referredBy={referredByCode}
      />

      {/* Main Single-Page Content */}
      <main className="flex-1">
        <Hero
          onApplyClick={scrollToApply}
          onLoginClick={() => {
            if (isAuthenticated) {
              handleOpenPortal();
            } else {
              setIsLoginOpen(true);
            }
          }}
        />

        <Overview />

        <div id="partnership">
          <HowItWorks />
        </div>

        <Benefits />

        <Faq />

        <ApplicationForm
          onOpenTerms={() => setLegalModalType('terms')}
          onOpenPrivacy={() => setLegalModalType('privacy')}
          referredBy={referredByCode}
        />
      </main>

      {/* Public Footer */}
      <Footer
        onOpenTerms={() => setLegalModalType('terms')}
        onOpenPrivacy={() => setLegalModalType('privacy')}
        onOpenLogin={() => {
          if (isAuthenticated) {
            handleOpenPortal();
          } else {
            setIsLoginOpen(true);
          }
        }}
        onOpenInquiry={() => setIsInquiryOpen(true)}
      />

      {/* Modals & Portals */}
      <LoginModal
        isOpen={isLoginOpen}
        onClose={() => setIsLoginOpen(false)}
        onSuccess={handleOpenPortal}
      />

      <StatusLookupModal
        isOpen={isStatusLookupOpen}
        onClose={() => setIsStatusLookupOpen(false)}
      />

      <LegalModal
        isOpen={legalModalType !== null}
        type={legalModalType || 'terms'}
        onClose={() => setLegalModalType(null)}
      />

      <ClientInquiryModal
        isOpen={isInquiryOpen}
        onClose={() => setIsInquiryOpen(false)}
        referralCode={referredByCode}
      />

      {/* Select a workspace when one account has both client and affiliate memberships. */}
      {portalChoiceOpen && isAuthenticated && user && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-stone-950/75 p-4">
          <div className="w-full max-w-md border border-[#E2DDD3] bg-[#FAF9F6] p-7 shadow-2xl">
            <h3 className="font-serif text-2xl text-[#0A192F]">Choose Your R3 Portal</h3>
            <p className="mt-2 mb-6 text-xs text-stone-600">This account has both client membership and affiliate partnership access. Select the workspace you want to open.</p>
            <div className="grid gap-3">
              <button onClick={() => openSelectedPortal('client')} className="border border-[#0A192F] bg-[#0A192F] px-4 py-3 text-left text-xs uppercase tracking-widest text-white hover:bg-[#112240]">Client Membership Portal</button>
              <button onClick={() => openSelectedPortal('affiliate')} className="border border-stone-300 bg-white px-4 py-3 text-left text-xs uppercase tracking-widest text-[#0A192F] hover:border-[#0A192F]">Affiliate Partner Portal</button>
            </div>
            <button onClick={() => setPortalChoiceOpen(false)} className="mt-5 text-xs text-stone-500 hover:text-[#0A192F]">Cancel</button>
          </div>
        </div>
      )}

      {/* Private Portals */}
      {isPortalOpen && isAuthenticated && user && (
        (() => {
          const roles = getEffectiveUserRoles(user);
          const administrativeRoles = ['super_admin', 'affiliate_manager', 'finance_manager', 'compliance_officer'];
          const hasAdministrativeAccess = roles.some(role => administrativeRoles.includes(role));
          // Privileged staff access always takes precedence over any stale member-portal
          // selection left in component state from a previous client/affiliate session.
          const selectedPortal = hasAdministrativeAccess
            ? 'admin'
            : activePortalRole || (roles.includes('affiliate') ? 'affiliate' : 'client');

          return selectedPortal === 'admin' ? (
            <AdminPortal onClose={() => setIsPortalOpen(false)} />
          ) : selectedPortal === 'affiliate' ? (
            <AffiliatePortal onClose={() => setIsPortalOpen(false)} />
          ) : (
            <ClientPortal onClose={() => setIsPortalOpen(false)} />
          );
        })()
      )}

      {/* Modals and portal render clean with no demo switchers */}
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}
