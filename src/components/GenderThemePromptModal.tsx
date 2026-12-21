import React, { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import type { UserGender } from '../utils/canteenLogic';

/**
 * Shown once right after sign-in when an account does not yet have a saved gender.
 * Lets the student choose Boy (Black & White) or Girl (Pink Accent) with instant
 * live theme preview and persists the choice to Firestore.
 */
export const GenderThemePromptModal: React.FC = () => {
  const { currentUser, updateOwnGender, setPreviewPalette } = useCanteen();
  const [saving, setSaving] = useState(false);

  // Only prompt signed-in customers who have never chosen a gender yet.
  if (!currentUser || currentUser.role !== 'customer' || currentUser.gender !== undefined) {
    return null;
  }

  const handleSelect = async (gender: UserGender) => {
    setSaving(true);
    try {
      await updateOwnGender(gender);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="gender-prompt-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-[2px]"
    >
      <div className="mac-glass-card animate-terms-popup-in w-full max-w-md rounded-2xl p-6 sm:p-7">
        <div className="text-canteen-accent flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.16em]">
          <Sparkles className="h-3.5 w-3.5" />
          <span>Personalize Your Experience</span>
        </div>

        <h2
          id="gender-prompt-title"
          className="mt-3 font-display text-2xl font-bold tracking-[-0.025em] text-slate-900"
        >
          Choose your canteen theme
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
          Pick one to unlock your matching color theme and personalized popular picks on the menu.
          You can change this anytime in Profile.
        </p>

        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={saving}
            data-testid="gender-prompt-boy"
            onMouseEnter={() => setPreviewPalette('mono')}
            onMouseLeave={() => setPreviewPalette(null)}
            onClick={() => void handleSelect('male')}
            className="group flex min-h-[104px] flex-col justify-between rounded-xl border border-[#0d0d0e]/20 bg-[#0d0d0e] p-4 text-left text-white transition hover:bg-[#1f1f24] disabled:opacity-50 cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-white/70">
                01
              </span>
              <span className="h-3 w-3 rounded-full border border-white/40 bg-white" />
            </div>
            <div>
              <p className="font-display text-lg font-bold leading-none text-white">Boy</p>
              <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.08em] text-white/70">
                Black &amp; White Bold
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={saving}
            data-testid="gender-prompt-girl"
            onMouseEnter={() => setPreviewPalette('rose')}
            onMouseLeave={() => setPreviewPalette(null)}
            onClick={() => void handleSelect('female')}
            className="group flex min-h-[104px] flex-col justify-between rounded-xl border border-[#c93b6b]/60 bg-[#111113] p-4 text-left text-white transition hover:border-[#ec7fa4] hover:bg-[#19191d] disabled:opacity-50 cursor-pointer"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#ec7fa4]">
                02
              </span>
              <span className="h-3 w-3 rounded-full bg-[#ec7fa4]" />
            </div>
            <div>
              <p className="font-display text-lg font-bold leading-none text-white">Girl</p>
              <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.08em] text-[#ec7fa4]">
                Sleek + Pink Detail
              </p>
            </div>
          </button>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => {
            setPreviewPalette(null);
            void handleSelect('unspecified');
          }}
          className="mt-4 w-full min-h-[38px] rounded-[6px] font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-white/10 dark:hover:text-white disabled:opacity-50 cursor-pointer"
        >
          Skip for now
        </button>
      </div>
    </div>
  );
};
