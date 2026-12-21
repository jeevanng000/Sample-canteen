import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  ChefHat,
  GraduationCap,
  LogOut,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
  UtensilsCrossed,
} from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import { type ThemePreference } from '../utils/canteenLogic';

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
    quickDemoLogin,
    requestPasswordReset,
    logout,
    authLoading,
    authError,
    clearAuthError,
    themePreference,
    setThemePreference,
  } = useCanteen();

  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [studentStaffId, setStudentStaffId] = useState('');
  const [resetMessage, setResetMessage] = useState<string | null>(null);

  useEffect(() => {
    setMode('login');
    // Never pre-fill credentials: sign-in is a real Firebase session that is
    // shared across every device, so users enter their own account details.
    setEmail('');
    setPassword('');
    setFullName('');
    setStudentStaffId('');
    setResetMessage(null);
  }, [activePortal]);

  // Kitchen/Admin staff sign up on the Ordering website first (real Firebase
  // account with their own password); an admin then promotes that email. The
  // staff portals therefore only ever LOG IN.
  const takesStaffSignup = activePortal === 'kitchen' || activePortal === 'admin';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (activePortal !== 'order' || mode === 'login') {
      await loginWithEmail(email, password);
    } else {
      await signupWithEmail(email, password, fullName, studentStaffId);
    }
  };

  const portalMeta =
    activePortal === 'kitchen'
      ? {
          badge: 'SAPTHAGIRI NPS UNIVERSITY · Kitchen Portal',
          brand: 'Saptien Kitchen',
          headline: 'Live kitchen preparation queue, countdown timers & stock control.',
          subtext:
            'Restricted to authorized Kitchen Staff and Canteen Administrators at SAPTHAGIRI NPS UNIVERSITY.',
          formTitle: 'Kitchen Staff Sign In',
          formSubtext: 'Enter your authorized staff email to open the live order queue shared across every device.',
          submitLabel: 'Sign In to Kitchen Website',
          demoRole: 'kitchen' as const,
          demoLabel: 'Explore Kitchen Demo (this device only)',
          Icon: ChefHat,
        }
      : activePortal === 'admin'
        ? {
            badge: 'SAPTHAGIRI NPS UNIVERSITY · Admin Portal',
            brand: 'Saptien Payment & Admin',
            headline: 'Daily payment reconciliation, wallet top-ups, sales analytics & menu control.',
            subtext:
              'Strictly restricted to Canteen Administrators. Verify SaptienPay & Wallet activity against database orders and manage SAPTHAGIRI NPS UNIVERSITY campus operations.',
            formTitle: 'Administrator Sign In',
            formSubtext: 'Enter your administrator email to access payment checking & admin tools.',
            submitLabel: 'Sign In to Payment & Admin Website',
            demoRole: 'admin' as const,
            demoLabel: 'Explore Admin Demo (this device only)',
            Icon: ShieldCheck,
          }
        : {
            badge: 'SAPTHAGIRI NPS UNIVERSITY · Open to Everyone',
            brand: 'Saptien',
            headline: 'Skip the break-hour queue. Pre-order fresh Namma Bengaluru tiffin.',
            subtext:
              'Open to students, lecturers, parents, and campus visitors at SAPTHAGIRI NPS UNIVERSITY — order with any email, get live token tracking, and earn quiet-slot discounts.',
            formTitle: mode === 'login' ? 'Sign in to Pre-Order' : 'Create Your Account',
            formSubtext:
              mode === 'login'
                ? 'Use any email address (student, faculty, Gmail, parent, or visitor) to sign in and order.'
                : 'Open to everyone — all new accounts start as Customer by default.',
            submitLabel: mode === 'login' ? 'Log In to Ordering Website' : 'Create Account & Order',
            demoRole: 'customer' as const,
            demoLabel: 'Explore Ordering Demo (this device only)',
            Icon: UtensilsCrossed,
          };

  const PortalIcon = portalMeta.Icon;

  const themeOptions: {
    id: ThemePreference;
    label: string;
    icon: React.FC<{ className?: string }>;
  }[] = [
    { id: 'system', label: 'System', icon: Monitor },
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
  ];

  const handlePasswordReset = async () => {
    const res = await requestPasswordReset(email);
    setResetMessage(res.message);
  };

  return (
    <div className="ios-ambient-canvas min-h-screen px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl">
        <div className="mb-4 flex items-center justify-end">
          <div
            role="group"
            aria-label="Theme mode"
            className="mac-pill-inactive inline-flex items-center gap-0.5 rounded-2xl p-1"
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
                  className={`inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer whitespace-nowrap ${
                    active
                      ? 'mac-pill-active'
                      : 'text-slate-600 hover:bg-white/70 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3 w-3" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
          {/* Left Column: Serene Frosted Glass Website Identity */}
          <div className="mac-glass-card flex flex-col justify-between rounded-3xl p-7 text-slate-900 sm:p-8 lg:col-span-6">
            <div>
              <div className="mac-pill-inactive inline-flex items-center gap-2 rounded-xl px-3 py-1 font-mono text-[11px] font-semibold text-amber-700">
                <span>{portalMeta.badge}</span>
              </div>

              <div className="mt-5 flex items-center gap-3">
                <div className="mac-pill-active flex h-11 w-11 items-center justify-center rounded-2xl">
                  <PortalIcon className="h-5 w-5" />
                </div>
                <span className="font-display text-xl font-bold tracking-tight text-slate-900">
                  {portalMeta.brand}
                </span>
              </div>

              <h1 className="mt-6 font-display text-3xl font-bold leading-tight text-slate-900 sm:text-4xl">
                {portalMeta.headline}
              </h1>
              <p className="mt-3.5 text-sm leading-relaxed text-slate-600">
                {portalMeta.subtext}
              </p>

              <div className="mt-7 space-y-2.5 rounded-2xl border border-white/70 bg-white/50 p-4 text-xs text-slate-600 dark:border-slate-700/80 dark:bg-slate-800/65">
                <div className="flex items-center justify-between">
                  <span>Website Isolation</span>
                  <span className="font-mono font-semibold text-amber-700">
                    {activePortal === 'order'
                      ? 'Customer Ordering Only'
                      : activePortal === 'kitchen'
                        ? 'Kitchen Staff & Admin Only'
                        : 'Canteen Admin Only'}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-slate-200/60 pt-2.5">
                  <span>Realtime Sync</span>
                  <span className="font-mono font-semibold text-emerald-700">
                    Firebase · every device
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-slate-200/60 pt-2.5">
                  <span>Slot &amp; Payment Protection</span>
                  <span className="font-mono font-semibold text-sky-700">
                    SaptienPay UPI &amp; Saptien Wallet
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-7 border-t border-slate-200/70 pt-6">
              {firebaseProfile ? (
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed text-slate-600">
                    Signed in as <strong className="text-slate-900">{firebaseProfile.email}</strong>{' '}
                    ({firebaseProfile.role.toUpperCase()}) — this account does not have access to this
                    website. Sign out and use an account with the right role.
                  </p>
                  <button
                    type="button"
                    onClick={() => void logout()}
                    className="mac-pill-inactive flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold text-slate-800 cursor-pointer"
                  >
                    <LogOut className="h-4 w-4 text-amber-600" />
                    <span>Sign Out &amp; Switch Account</span>
                  </button>
                </div>
              ) : activePortal === 'order' ? (
                <>
                  <p className="text-xs font-semibold text-slate-700">
                    Just looking around? Demo access for ordering
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
                    Demo sessions stay on this device — orders are never sent to the kitchen.
                  </p>
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() => quickDemoLogin('customer')}
                      className="mac-pill-active flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold cursor-pointer"
                    >
                      <GraduationCap className="h-4 w-4" />
                      <span>{portalMeta.demoLabel}</span>
                    </button>
                  </div>
                </>
              ) : (
                <p className="text-xs leading-relaxed text-slate-500">
                  Demo access is disabled on staff portals. Sign in with an authorized account to continue.
                </p>
              )}
            </div>
          </div>

          {/* Right Column: Portal-Specific Login / Signup Form */}
          <div className="mac-glass-card flex flex-col justify-between rounded-3xl p-6 sm:p-8 lg:col-span-6">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {activePortal === 'order' ? (
                  <div className="mac-pill-inactive flex rounded-xl p-1">
                    <button
                      type="button"
                      aria-pressed={mode === 'login'}
                      onClick={() => {
                        setMode('login');
                        clearAuthError();
                      }}
                      className={`min-h-[40px] rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                        mode === 'login'
                          ? 'mac-pill-active'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                      }`}
                    >
                      Log In
                    </button>
                    <button
                      type="button"
                      aria-pressed={mode === 'signup'}
                      onClick={() => {
                        setMode('signup');
                        clearAuthError();
                      }}
                      className={`min-h-[40px] rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap ${
                        mode === 'signup'
                          ? 'mac-pill-active'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                      }`}
                    >
                      Sign Up
                    </button>
                  </div>
                ) : (
                  <span className="rounded-xl bg-slate-100 px-3 py-1.5 font-mono text-xs font-semibold text-slate-700">
                    Authorized Staff Login Only
                  </span>
                )}

                {takesStaffSignup && mode === 'login' && (
                  <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
                    First time? Sign up once on the{' '}
                    <button
                      type="button"
                      onClick={() => navigateToPortal('order')}
                      className="font-semibold text-slate-700 underline underline-offset-2 cursor-pointer"
                    >
                      Ordering website
                    </button>{' '}
                    with the same email, then ask an admin to grant{' '}
                    {activePortal === 'kitchen' ? 'Kitchen' : 'Admin'} access under Roles.
                  </p>
                )}

                {activePortal === 'admin' && (
                  <button
                    type="button"
                    onClick={onOpenGuide}
                    className="mac-pill-inactive inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-700 cursor-pointer whitespace-nowrap"
                  >
                    <BookOpen className="h-3.5 w-3.5 text-amber-600" />
                    <span>Firebase Guide</span>
                  </button>
                )}
              </div>

              <h2 className="mt-6 font-display text-2xl font-bold text-slate-900">
                {portalMeta.formTitle}
              </h2>
              <p className="mt-1 text-xs text-slate-500">{portalMeta.formSubtext}</p>

              {authError && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-xs font-medium text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{authError}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                {activePortal === 'order' && mode === 'signup' && (
                  <>
                    <div>
                      <label
                        htmlFor="signup-fullname"
                        className="block text-xs font-semibold text-slate-700"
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
                        placeholder="e.g. Ananya Krishnan"
                        className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-slate-200/90 px-3.5 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-hidden"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="signup-id"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Student / Staff ID{' '}
                        <span className="font-normal text-slate-400">(optional for parents &amp; visitors)</span>
                      </label>
                      <input
                        id="signup-id"
                        type="text"
                        maxLength={64}
                        value={studentStaffId}
                        onChange={(e) => setStudentStaffId(e.target.value)}
                        placeholder="e.g. CS23B018, STAFF-104, or leave blank"
                        className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-slate-200/90 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-amber-500 focus:outline-hidden"
                      />
                    </div>
                  </>
                )}

                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-xs font-semibold text-slate-700"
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
                          : 'you@gmail.com or name@snpsu.edu.in'
                    }
                    className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-slate-200/90 px-3.5 py-2 font-mono text-sm text-slate-900 focus:border-amber-500 focus:outline-hidden"
                  />
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="block text-xs font-semibold text-slate-700"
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
                    className="mt-1.5 block min-h-[44px] w-full rounded-xl border border-slate-200/90 px-3.5 py-2 text-sm text-slate-900 focus:border-amber-500 focus:outline-hidden"
                  />
                </div>

                {mode === 'login' && (
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={handlePasswordReset}
                      className="text-[11px] font-semibold text-slate-600 underline underline-offset-2 hover:text-slate-900 cursor-pointer"
                    >
                      Forgot password?
                    </button>
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Resets go to your email
                    </span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={authLoading}
                  className="mac-pill-active flex min-h-[48px] w-full items-center justify-center rounded-xl px-4 py-3 text-sm font-bold transition disabled:opacity-50 cursor-pointer"
                >
                  {authLoading ? 'Please wait...' : portalMeta.submitLabel}
                </button>
              </form>

              {resetMessage && (
                <p
                  role="status"
                  className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-[11px] font-medium leading-relaxed text-slate-700"
                >
                  {resetMessage}
                </p>
              )}

              <div className="mt-4">
                <button
                  type="button"
                  onClick={loginWithGoogle}
                  disabled={authLoading}
                  className="mac-pill-inactive flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  <span>{activePortal === 'order' ? 'Sign in with Google' : 'Sign in with Google (Authorized Staff Email)'}</span>
                </button>
              </div>
            </div>

            <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
              Each website enforces strict role-based access control.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
