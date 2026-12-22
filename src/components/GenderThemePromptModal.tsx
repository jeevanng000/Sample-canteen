import React, { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import type { UserGender } from '../utils/canteenLogic';

/**
 * Shown once right after sign-in when an account does not yet have a saved gender.
 * Asks the student Boy or Girl and automatically applies the matching app theme
 * in the background when saved to Firestore.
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
    setPreviewPalette(null);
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
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto overscroll-y-contain touch-pan-y bg-black/55 p-4 backdrop-blur-[2px] sm:items-center"
    >
      <div className="mac-glass-card animate-terms-popup-in my-auto w-full max-w-md rounded-2xl p-6 sm:p-7">
        <div className="text-canteen-accent flex items-center gap-2 font-mono text-[10px] font-semibold uppercase tracking-[0.16em]">
          <Sparkles className="h-3.5 w-3.5" />
          <span>Gender</span>
        </div>

        <h2
          id="gender-prompt-title"
          className="mt-3 font-display text-2xl font-bold tracking-[-0.025em] text-slate-900"
        >
          What&apos;s your gender?
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
          We&apos;ll set your look and personalize popular picks. You can switch colors anytime in
          Profile.
        </p>

        <div className="mt-6 grid grid-cols-2 gap-3">
          <button
            type="button"
            disabled={saving}
            data-testid="gender-prompt-boy"
            onClick={() => void handleSelect('male')}
            className="mac-pill-inactive flex min-h-[76px] items-center justify-center rounded-xl px-4 py-4 text-center transition hover:border-[#0d0d0e] dark:hover:border-white disabled:opacity-50 cursor-pointer"
          >
            <span className="font-display text-lg font-bold leading-none text-slate-900">Boy</span>
          </button>

          <button
            type="button"
            disabled={saving}
            data-testid="gender-prompt-girl"
            onClick={() => void handleSelect('female')}
            className="mac-pill-inactive flex min-h-[76px] items-center justify-center rounded-xl px-4 py-4 text-center transition hover:border-[#0d0d0e] dark:hover:border-white disabled:opacity-50 cursor-pointer"
          >
            <span className="font-display text-lg font-bold leading-none text-slate-900">Girl</span>
          </button>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSelect('unspecified')}
          className="mt-4 w-full min-h-[38px] rounded-[6px] font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-white/10 dark:hover:text-white disabled:opacity-50 cursor-pointer"
        >
          Skip for now
        </button>
      </div>
    </div>
  );
};
