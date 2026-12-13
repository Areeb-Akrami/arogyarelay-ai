import React, { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Globe, LogIn, LogOut, Menu, X } from 'lucide-react';
import { auth, authFetch, logOut, signInWithGoogle } from './lib/firebase';
import { CitizenPortal } from './components/CitizenPortal';
import { GuidanceCentre } from './components/GuidanceCentre';
import { ReliefDashboard } from './components/ReliefDashboard';
import { AdminConsole } from './components/AdminConsole';
import type { AppMode, SupportedLanguage, UserProfile } from './types';

type ActiveView = 'citizen' | 'guidance' | 'relief' | 'admin';

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>('citizen');
  const [mode, setMode] = useState<AppMode>('demo');
  const [language, setLanguage] = useState<SupportedLanguage>('en');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  // Listen for Google Maps Platform Demo Key quota exhaustion events
  useEffect(() => {
    const onQuota = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Reset scroll position to top when switching top-level views
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [activeView]);

  // Sync Firebase Auth state with PostgreSQL profile & role
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (!user) {
        setProfile(null);
        return;
      }
      try {
        const resp = await authFetch('/api/me');
        if (resp.ok) {
          const data = await resp.json();
          setProfile(data.profile);
        }
      } catch (err) {
        console.error('Failed to sync profile:', err);
      }
    });
    return () => unsub();
  }, []);

  async function handleSignIn() {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(
        err instanceof Error
          ? err.message
          : 'Google sign-in popup was cancelled or blocked by your browser.',
      );
    }
  }

  async function handleSignOut() {
    await logOut();
    setProfile(null);
  }

  const navItems: Array<{ id: ActiveView; label: string }> = [
    { id: 'citizen', label: 'Citizen Portal' },
    { id: 'guidance', label: 'Health Guidance' },
    { id: 'relief', label: 'Relief Dashboard' },
    { id: 'admin', label: 'Admin Console' },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Google Maps Platform Auto-Provisioned Demo Key Quota Banner */}
      {mapsQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Top Navigation Bar: Strict 3-Zone Contract (Wordmark | 4 Nav Links | 1 Primary Action) */}
      <header className="bg-[#0B1F3A] text-white border-b border-[#132d52] sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveView('citizen')}
            className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0 text-left hover:text-teal-200 transition-colors"
          >
            ArogyaRelay AI
          </button>

          {/* Zone 2: 4 Clean Single-Line Navigation Links */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b-2 ${
                  activeView === item.id
                    ? 'text-white border-teal-400'
                    : 'text-slate-300 border-transparent hover:text-white hover:border-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action (Sign In / Account) + Mobile Menu Button */}
          <div className="flex items-center gap-2 shrink-0">
            {firebaseUser ? (
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="px-3.5 py-2 text-xs font-semibold bg-[#132d52] hover:bg-[#1e406d] text-white rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-2"
              >
                <span className="max-w-[140px] truncate">
                  {profile?.fullName || firebaseUser.email}
                </span>
                <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="px-4 py-2 text-xs font-semibold bg-teal-600 hover:bg-teal-500 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
              >
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                Sign In
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              className="md:hidden p-2 rounded-lg text-slate-200 hover:bg-[#132d52]"
            >
              {mobileMenuOpen ? (
                <X className="w-5 h-5" aria-hidden="true" />
              ) : (
                <Menu className="w-5 h-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="md:hidden border-t border-[#132d52] px-4 py-3 space-y-1 bg-[#0B1F3A]"
          >
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveView(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium ${
                  activeView === item.id
                    ? 'bg-[#132d52] text-white'
                    : 'text-slate-300 hover:bg-[#132d52]/60 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
        )}
      </header>

      {/* Workspace Operational Toolbar (Mode Isolation & Language Selection) */}
      <div className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md" role="group" aria-label="Environment mode">
              <button
                type="button"
                onClick={() => setMode('demo')}
                className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors whitespace-nowrap ${
                  mode === 'demo'
                    ? 'bg-amber-100 text-amber-950'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Demo Mode
              </button>
              <button
                type="button"
                onClick={() => setMode('live')}
                className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors whitespace-nowrap ${
                  mode === 'live'
                    ? 'bg-[#0B1F3A] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Live Operations
              </button>
            </div>

            {mode === 'demo' ? (
              <span className="text-amber-900 font-medium">
                DEMO DATA active — synthetic scenarios isolated from live operational records.
              </span>
            ) : (
              <span className="text-slate-600">
                Live Operational Mode
                {profile ? ` · Signed in as ${profile.role.replace('_', ' ')}` : ' · Citizen public intake'}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Globe className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            <label htmlFor="workspace-language" className="sr-only">
              Select interface and voice language
            </label>
            <select
              id="workspace-language"
              value={language}
              onChange={(e) => setLanguage(e.target.value as SupportedLanguage)}
              className="h-7 px-2 text-xs font-medium border border-slate-300 rounded bg-white text-slate-800"
            >
              <option value="en">English</option>
              <option value="kn">ಕನ್ನಡ (Kannada)</option>
              <option value="hi">हिन्दी (Hindi)</option>
            </select>
          </div>
        </div>
      </div>

      {authError && (
        <div className="max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 pt-4">
          <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-800 flex items-center justify-between">
            <span>{authError}</span>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              className="font-semibold underline ml-4"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {activeView === 'citizen' && (
          <CitizenPortal
            mode={mode}
            language={language}
            onLanguageChange={setLanguage}
            onNavigateGuidance={() => setActiveView('guidance')}
          />
        )}
        {activeView === 'guidance' && <GuidanceCentre language={language} />}
        {activeView === 'relief' && (
          <ReliefDashboard
            mode={mode}
            profile={profile}
            onSignIn={() => void handleSignIn()}
            onSwitchToDemo={() => setMode('demo')}
            quotaExceeded={mapsQuotaExceeded}
          />
        )}
        {activeView === 'admin' && (
          <AdminConsole profile={profile} onSignIn={() => void handleSignIn()} />
        )}
      </main>

      {/* Clean Institutional Footer */}
      <footer className="bg-white border-t border-slate-200 mt-12">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-slate-500">
          <div>
            <span className="font-semibold text-[#0B1F3A]">ArogyaRelay AI</span>
            <span aria-hidden="true"> · </span>
            <span>Healthcare should never stop when disaster strikes.</span>
          </div>
          <div>
            Not a medical diagnosis tool or replacement for official emergency services. Every
            guidance source is verified.
          </div>
        </div>
      </footer>
    </div>
  );
}
