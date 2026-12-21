import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  LogOut,
  Monitor,
  Moon,
  Sun,
} from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import { resolveThemePalette, type ThemePreference, type UserGender } from '../utils/canteenLogic';
import { SaptienLogo } from './SaptienLogo';

interface AuthScreenProps {
  onOpenGuide: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onOpenGuide }) => {
  const {
    activePortal,
    navigateToPortal,
    firebaseProfile,
    loginWithEmail,
    signupWithEmail,
    loginWithGoogle,
    requestPasswordReset,
    logout,
    authLoading,
    authError,
    clearAuthError,
    themePreference,
    setThemePreference,
    themePalette,
    setPreviewPalette,
  } = useCanteen();

  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [studentStaffId, setStudentStaffId] = useState('');
  const [gender, setGender] = useState<UserGender>('male');
  const [resetMessage, setResetMessage] = useState<string | null>(null);

  useEffect(() => {
    setMode('login');
    setEmail('');
    setPassword('');
    setFullName('');
    setStudentStaffId('');
    setResetMessage(null);
  }, [activePortal]);

  useEffect(() => {
    return () => {
      setPreviewPalette(null);
    };
  }, [setPreviewPalette]);

  const handleSelectGender = (next: UserGender) => {
    setGender(next);
    setPreviewPalette(resolveThemePalette(next));
  };

  const takesStaffSignup = activePortal === 'kitchen' || activePortal === 'admin';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (activePortal !== 'order' || mode === 'login') {
      await loginWithEmail(email, password);
    } else {
      await signupWithEmail(email, password, fullName, studentStaffId, gender);
    }
  };

  const portalMeta =
    activePortal === 'kitchen'
      ? {
          indexTag: 'PORTAL 02 · KITCHEN DISPATCH',
          subtitle: 'Sapthagiri NPS University · Kitchen',
          headline: 'Live kitchen queue, timers & stock control.',
          subtext:
            'Authorized Kitchen Staff and Canteen Administrators only. Every update syncs instantaneously across counters.',
          formTitle: 'Kitchen Sign In',
          formSubtext: 'Enter your authorized staff email to open the live dispatch queue.',
          submitLabel: 'Enter Kitchen',
          accessLabel: 'Kitchen Staff & Admin',
        }
      : activePortal === 'admin'
        ? {
            indexTag: 'PORTAL 03 · OPERATIONS & ADMIN',
            subtitle: 'Sapthagiri NPS University · Admin',
            headline: 'Reconciliation, wallet ledger & menu control.',
            subtext:
              'Strictly restricted to Canteen Administrators. Audit payments, issue wallet credits, and manage campus operations.',
            formTitle: 'Administrator Sign In',
            formSubtext: 'Enter your administrator email to access operations and payment checks.',
            submitLabel: 'Enter Admin',
            accessLabel: 'Administrators Only',
          }
        : {
            indexTag: 'PORTAL 01 · CAMPUS DINING',
            subtitle: 'Sapthagiri NPS University Canteen',
            headline: 'Order ahead. Skip the queue.',
            subtext:
              'Open to students, faculty, parents, and campus visitors. Reserve your pickup slot, pay cleanly, and collect by token.',
            formTitle: mode === 'login' ? 'Sign In' : 'Create Account',
            formSubtext:
              mode === 'login'
                ? 'Use any valid email address (student, faculty, Gmail, or visitor).'
                : 'All new accounts start with standard ordering access.',
            submitLabel: mode === 'login' ? 'Continue to Menu' : 'Create Account',
            accessLabel: 'Students, Faculty & Visitors',
          };

  const themeOptions: {
    id: ThemePreference;
    label: string;
    icon: React.FC<{ className?: string }>;
  }[] = [
    { id: 'system', label: 'Auto', icon: Monitor },
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
  ];

  const handlePasswordReset = async () => {
    const res = await requestPasswordReset(email);
    setResetMessage(res.message);
  };

  return (
    <div className="auth-shell-root min-h-screen bg-[#f8f8f9] text-[#0d0d0e] dark:bg-[#09090b] dark:text-[#f4f4f5]">
      {/* Minimal Architectural Top Bar */}
      <header className="auth-shell-header border-b border-[#0d0d0e]/10 bg-white dark:border-white/10 dark:bg-[#09090b]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
          <SaptienLogo variant="header" subtitle="Sapthagiri NPS University Canteen" />
          <div className="flex items-center gap-1.5 sm:gap-2">
            <div
              role="group"
              aria-label="Accent style"
              className="mac-pill-inactive inline-flex items-center p-0.5"
            >
              <button
                type="button"
                aria-pressed={themePalette === 'mono'}
                title="Black & White Bold"
                onClick={() => handleSelectGender('male')}
                className={`inline-flex min-h-[28px] items-center gap-1 px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer whitespace-nowrap ${
                  themePalette === 'mono'
                    ? 'mac-pill-active'
                    : 'text-slate-600 hover:text-slate-900 dark:text-[#92929c] dark:hover:text-white'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-[1px] ${
                    themePalette === 'mono'
                      ? 'bg-white dark:bg-[#09090b]'
                      : 'bg-[#0d0d0e] dark:bg-[#f4f4f5]'
                  }`}
                />
                <span className="hidden sm:inline">B&amp;W</span>
              </button>
              <button
                type="button"
                aria-pressed={themePalette === 'rose'}
                title="Pink Accent"
                onClick={() => handleSelectGender('female')}
                className={`inline-flex min-h-[28px] items-center gap-1 px-2 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] transition cursor-pointer whitespace-nowrap ${
                  themePalette === 'rose'
                    ? 'mac-pill-active'
                    : 'text-slate-600 hover:text-slate-900 dark:text-[#92929c] dark:hover:text-white'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    themePalette === 'rose'
                      ? 'bg-white dark:bg-[#09090b]'
                      : 'bg-[#c93b6b] dark:bg-[#ec7fa4]'
                  }`}
                />
                <span className="hidden sm:inline">Pink</span>
              </button>
            </div>
            <div
              role="group"
              aria-label="Theme mode"
              className="mac-pill-inactive inline-flex items-center p-0.5"
            >
              {themeOptions.map((opt) => {
                const Icon = opt.icon;
                const active = themePreference === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setThemePreference(opt.id)}
                    className={`inline-flex min-h-[28px] items-center gap-1 px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] transition cursor-pointer whitespace-nowrap ${
                      active
                        ? 'mac-pill-active'
                        : 'text-slate-600 hover:text-slate-900 dark:text-[#92929c] dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-3 w-3" />
                    <span className="hidden sm:inline">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </header>

      {/* Hairline Architectural Split Grid */}
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8 lg:py-16">
        <div className="auth-shell-frame grid grid-cols-1 border border-[#0d0d0e]/12 bg-white dark:border-white/12 dark:bg-[#111113] lg:grid-cols-12">
          {/* Left Panel: Editorial Brand Statement (stacks beneath form on mobile) */}
          <section className="auth-shell-divider order-2 flex flex-col justify-between border-t border-[#0d0d0e]/12 p-6 sm:p-10 lg:order-1 lg:col-span-6 lg:border-t-0 lg:border-r dark:border-white/12">
            <div>
              <div className="auth-shell-accent text-canteen-accent flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.18em]">
                <span aria-hidden="true" className="inline-block h-1.5 w-1.5 bg-current" />
                <span>{portalMeta.indexTag}</span>
              </div>

              <div className="mt-7">
                <SaptienLogo variant="full" subtitle={portalMeta.subtitle} />
              </div>

              <h1 className="mt-9 font-display text-3xl font-bold leading-[1.06] tracking-[-0.035em] text-[#0d0d0e] dark:text-[#f4f4f5] sm:text-5xl">
                {portalMeta.headline}
              </h1>

              <p className="mt-5 max-w-md text-sm leading-relaxed text-[#52525b] dark:text-[#a1a1aa]">
                {portalMeta.subtext}
              </p>

              {/* Numbered Editorial Index */}
              <div className="mt-10 divide-y divide-[#0d0d0e]/10 border-y border-[#0d0d0e]/10 dark:divide-white/10 dark:border-white/10">
                <div className="flex items-center justify-between gap-4 py-3.5 text-xs">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717a] dark:text-[#8e8e98]">
                    01 · Access
                  </span>
                  <span className="font-medium text-[#0d0d0e] dark:text-[#f4f4f5]">
                    {portalMeta.accessLabel}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 py-3.5 text-xs">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717a] dark:text-[#8e8e98]">
                    02 · Sync
                  </span>
                  <span className="font-medium text-[#0d0d0e] dark:text-[#f4f4f5]">
                    Real-Time Live Token Tracking
                  </span>
                </div>
                <div className="flex items-center justify-between gap-4 py-3.5 text-xs">
                  <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#71717a] dark:text-[#8e8e98]">
                    03 · Checkout
                  </span>
                  <span className="font-medium text-[#0d0d0e] dark:text-[#f4f4f5]">
                    SaptienPay UPI &amp; Wallet
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-8 pt-2">
              {firebaseProfile ? (
                <div className="space-y-3 border-t border-[#0d0d0e]/10 pt-5 dark:border-white/10">
                  <p className="text-xs leading-relaxed text-[#52525b] dark:text-[#a1a1aa]">
                    Signed in as <strong className="text-[#0d0d0e] dark:text-white">{firebaseProfile.email}</strong>{' '}
                    ({firebaseProfile.role.toUpperCase()}) — this account does not have access to this
                    portal.
                  </p>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[6px] border border-[#0d0d0e]/20 bg-white px-4 py-2.5 text-xs font-semibold uppercase tracking-[0.1em] text-[#0d0d0e] hover:bg-[#f4f4f5] dark:border-white/20 dark:bg-[#18181b] dark:text-white dark:hover:bg-[#27272a] cursor-pointer"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>Sign Out &amp; Switch Account</span>
                  </button>
                </div>
              ) : (
                <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#71717a] dark:text-[#8e8e98] sm:tracking-[0.15em]">
                  Sapthagiri NPS University · Campus Pre-Order
                </p>
              )}
            </div>
          </section>

          {/* Right Panel: Crisp Minimal Login / Signup Form (first above the fold on mobile) */}
          <section className="order-1 flex flex-col justify-center p-6 sm:p-10 lg:order-2 lg:col-span-6">
            <div className="mx-auto w-full max-w-md">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {activePortal === 'order' ? (
                  <div className="mac-pill-inactive inline-flex p-0.5">
                    <button
                      type="button"
                      aria-pressed={mode === 'login'}
                      onClick={() => {
                        setMode('login');
                        clearAuthError();
                      }}
                      className={`min-h-[36px] px-4 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] cursor-pointer whitespace-nowrap ${
                        mode === 'login'
                          ? 'mac-pill-active'
                          : 'text-slate-600 hover:text-slate-900 dark:text-[#a1a1aa] dark:hover:text-white'
                      }`}
                    >
                      Log In
                    </button>
                    <button
                      type="button"
                      aria-pressed={mode === 'signup'}
                      onClick={() => {
                        setMode('signup');
                        setPreviewPalette(resolveThemePalette(gender));
                        clearAuthError();
                      }}
                      className={`min-h-[36px] px-4 py-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.1em] cursor-pointer whitespace-nowrap ${
                        mode === 'signup'
                          ? 'mac-pill-active'
                          : 'text-slate-600 hover:text-slate-900 dark:text-[#a1a1aa] dark:hover:text-white'
                      }`}
                    >
                      Sign Up
                    </button>
                  </div>
                ) : (
                  <span className="border border-[#0d0d0e]/14 bg-[#f8f8f9] px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#0d0d0e] dark:border-white/14 dark:bg-[#18181b] dark:text-[#f4f4f5]">
                    Authorized Staff Only
                  </span>
                )}

                {activePortal === 'admin' && (
                  <button
                    type="button"
                    onClick={onOpenGuide}
                    className="inline-flex min-h-[36px] items-center gap-1.5 border border-[#0d0d0e]/14 px-3 py-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.08em] text-[#0d0d0e] hover:bg-[#f4f4f5] dark:border-white/14 dark:text-[#f4f4f5] dark:hover:bg-[#1f1f23] cursor-pointer whitespace-nowrap"
                  >
                    <BookOpen className="text-canteen-accent h-3.5 w-3.5" />
                    <span>Firebase Guide</span>
                  </button>
                )}
              </div>

              {takesStaffSignup && mode === 'login' && (
                <p className="mt-3 text-[11px] leading-relaxed text-[#66666e] dark:text-[#a1a1aa]">
                  First time? Sign up on the{' '}
                  <button
                    type="button"
                    onClick={() => navigateToPortal('order')}
                    className="font-semibold text-[#0d0d0e] underline underline-offset-4 dark:text-white cursor-pointer"
                  >
                    Ordering portal
                  </button>{' '}
                  first, then ask an admin to grant{' '}
                  {activePortal === 'kitchen' ? 'Kitchen' : 'Admin'} access.
                </p>
              )}

              <h2 className="mt-7 font-display text-2xl font-bold tracking-[-0.025em] text-[#0d0d0e] dark:text-[#f4f4f5]">
                {portalMeta.formTitle}
              </h2>
              <p className="mt-1 text-xs text-[#66666e] dark:text-[#a1a1aa]">
                {portalMeta.formSubtext}
              </p>

              {authError && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2.5 border border-red-300 bg-red-50 p-3 text-xs font-medium text-red-900 dark:border-red-500/40 dark:bg-red-950/40 dark:text-red-200"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{authError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                {activePortal === 'order' && mode === 'signup' && (
                  <>
                    <div>
                      <label
                        htmlFor="signup-fullname"
                        className="block font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#52525b] dark:text-[#a1a1aa]"
                      >
                        Full Name
                      </label>
                      <input
                        id="signup-fullname"
                        type="text"
                        required
                        maxLength={120}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Ananya Krishnan"
                        className="mt-1.5 block min-h-[44px] w-full rounded-[6px] border border-[#0d0d0e]/16 px-3.5 py-2 text-sm text-[#0d0d0e] focus:outline-hidden"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="signup-id"
                        className="block font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#52525b] dark:text-[#a1a1aa]"
                      >
                        Student / Staff ID{' '}
                        <span className="font-normal normal-case tracking-normal text-[#71717a]">
                          (optional)
                        </span>
                      </label>
                      <input
                        id="signup-id"
                        type="text"
                        maxLength={64}
                        value={studentStaffId}
                        onChange={(e) => setStudentStaffId(e.target.value)}
                        placeholder="CS23B018 or leave blank"
                        className="mt-1.5 block min-h-[44px] w-full rounded-[6px] border border-[#0d0d0e]/16 px-3.5 py-2 font-mono text-sm text-[#0d0d0e] focus:outline-hidden"
                      />
                    </div>

                    <div>
                      <span className="block font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#52525b] dark:text-[#a1a1aa]">
                        Gender &amp; Theme
                      </span>
                      <div
                        role="radiogroup"
                        aria-label="Select gender and matching theme"
                        className="mt-1.5 grid grid-cols-3 gap-2"
                      >
                        <button
                          type="button"
                          role="radio"
                          aria-checked={gender === 'male'}
                          data-testid="signup-gender-male"
                          onClick={() => handleSelectGender('male')}
                          className={`flex min-h-[54px] flex-col items-start justify-center rounded-[6px] border px-3 py-2 text-left transition cursor-pointer ${
                            gender === 'male'
                              ? 'border-[#0d0d0e] bg-[#0d0d0e] text-white dark:border-[#f4f4f5] dark:bg-[#f4f4f5] dark:text-[#09090b]'
                              : 'border-[#0d0d0e]/16 bg-white text-[#0d0d0e] hover:border-[#0d0d0e]/40 dark:border-white/16 dark:bg-[#141417] dark:text-[#f4f4f5]'
                          }`}
                        >
                          <span className="font-display text-xs font-bold leading-none">Boy</span>
                          <span className="mt-1 font-mono text-[9px] uppercase tracking-[0.06em] opacity-75">
                            B&amp;W Bold
                          </span>
                        </button>

                        <button
                          type="button"
                          role="radio"
                          aria-checked={gender === 'female'}
                          data-testid="signup-gender-female"
                          onClick={() => handleSelectGender('female')}
                          className={`flex min-h-[54px] flex-col items-start justify-center rounded-[6px] border px-3 py-2 text-left transition cursor-pointer ${
                            gender === 'female'
                              ? 'border-[#c93b6b] bg-[#c93b6b] text-white dark:border-[#ec7fa4] dark:bg-[#ec7fa4] dark:text-[#09090b]'
                              : 'border-[#0d0d0e]/16 bg-white text-[#0d0d0e] hover:border-[#c93b6b] dark:border-white/16 dark:bg-[#141417] dark:text-[#f4f4f5] dark:hover:border-[#ec7fa4]'
                          }`}
                        >
                          <span className="inline-flex items-center gap-1.5 font-display text-xs font-bold leading-none">
                            <span>Girl</span>
                            <span
                              aria-hidden="true"
                              className={`h-1.5 w-1.5 rounded-full ${
                                gender === 'female'
                                  ? 'bg-white dark:bg-[#09090b]'
                                  : 'bg-[#c93b6b] dark:bg-[#ec7fa4]'
                              }`}
                            />
                          </span>
                          <span className="mt-1 font-mono text-[9px] uppercase tracking-[0.06em] opacity-75">
                            Pink Accent
                          </span>
                        </button>

                        <button
                          type="button"
                          role="radio"
                          aria-checked={gender === 'unspecified'}
                          data-testid="signup-gender-skip"
                          onClick={() => handleSelectGender('unspecified')}
                          className={`flex min-h-[54px] flex-col items-start justify-center rounded-[6px] border px-3 py-2 text-left transition cursor-pointer ${
                            gender === 'unspecified'
                              ? 'mac-pill-active'
                              : 'border-[#0d0d0e]/16 bg-white text-[#52525b] hover:border-[#0d0d0e]/35 dark:border-white/16 dark:bg-[#141417] dark:text-[#a1a1aa]'
                          }`}
                        >
                          <span className="font-display text-xs font-bold leading-none">Skip</span>
                          <span className="mt-1 font-mono text-[9px] uppercase tracking-[0.06em] opacity-75">
                            Classic
                          </span>
                        </button>
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <label
                    htmlFor="auth-email"
                    className="block font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#52525b] dark:text-[#a1a1aa]"
                  >
                    {activePortal === 'order'
                      ? 'Email Address'
                      : activePortal === 'kitchen'
                        ? 'Kitchen Staff Email'
                        : 'Administrator Email'}
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    required
                    maxLength={160}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={
                      activePortal === 'kitchen'
                        ? 'kitchen@snpsu.edu.in'
                        : activePortal === 'admin'
                          ? 'admin@snpsu.edu.in'
                          : 'you@gmail.com'
                    }
                    className="mt-1.5 block min-h-[44px] w-full rounded-[6px] border border-[#0d0d0e]/16 px-3.5 py-2 font-mono text-sm text-[#0d0d0e] focus:outline-hidden"
                  />
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="block font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#52525b] dark:text-[#a1a1aa]"
                  >
                    Password
                  </label>
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="mt-1.5 block min-h-[44px] w-full rounded-[6px] border border-[#0d0d0e]/16 px-3.5 py-2 text-sm text-[#0d0d0e] focus:outline-hidden"
                  />
                </div>

                {mode === 'login' && (
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={handlePasswordReset}
                      className="text-[11px] font-medium text-[#52525b] underline underline-offset-4 hover:text-[#0d0d0e] dark:text-[#a1a1aa] dark:hover:text-white cursor-pointer"
                    >
                      Forgot password?
                    </button>
                    <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-[#71717a] dark:text-[#8e8e98]">
                      Reset via email
                    </span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={authLoading}
                  className="mac-pill-active flex min-h-[46px] w-full items-center justify-center rounded-[6px] px-4 py-3 font-mono text-xs font-bold uppercase tracking-[0.14em] transition disabled:opacity-50 cursor-pointer"
                >
                  {authLoading ? 'Please wait...' : portalMeta.submitLabel}
                </button>
              </form>

              {resetMessage && (
                <p
                  role="status"
                  className="mt-3 border border-[#0d0d0e]/12 bg-[#f8f8f9] px-3 py-2 text-[11px] leading-relaxed text-[#3f3f46] dark:border-white/12 dark:bg-[#18181b] dark:text-[#d4d4d8]"
                >
                  {resetMessage}
                </p>
              )}

              <div className="mt-3.5">
                <button
                  type="button"
                  onClick={loginWithGoogle}
                  disabled={authLoading}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[6px] border border-[#0d0d0e]/18 bg-white px-4 py-2.5 text-xs font-semibold text-[#0d0d0e] hover:bg-[#f4f4f5] dark:border-white/18 dark:bg-[#141417] dark:text-[#f4f4f5] dark:hover:bg-[#1f1f23] cursor-pointer"
                >
                  <span>
                    {activePortal === 'order'
                      ? 'Continue with Google'
                      : 'Continue with Google (Authorized Staff)'}
                  </span>
                </button>
              </div>

              <p className="mt-6 text-center font-mono text-[10px] uppercase tracking-[0.12em] text-[#71717a] dark:text-[#8e8e98]">
                Role-verified access · SNPSU Canteen
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
};
