import React, { useEffect, useRef, useState } from 'react';
import { Laptop, Monitor, Moon, MoreVertical, Smartphone, Sun } from 'lucide-react';
import { useCanteen } from '../services/canteenContext';
import type { LayoutRatioMode, ThemePalette, ThemePreference } from '../utils/canteenLogic';

export interface MoreMenuItem {
  id: string;
  label: string;
  icon: React.FC<{ className?: string }>;
  onSelect: () => void;
  danger?: boolean;
  badge?: string;
}

interface MoreMenuButtonProps {
  items: MoreMenuItem[];
  showPreferences?: boolean;
  compact?: boolean;
  label?: string;
}

const THEME_OPTIONS: {
  id: ThemePreference;
  label: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'system', label: 'System', icon: Monitor },
  { id: 'light', label: 'Light', icon: Sun },
  { id: 'dark', label: 'Dark', icon: Moon },
];

const LAYOUT_OPTIONS: {
  id: LayoutRatioMode;
  label: string;
  icon?: React.FC<{ className?: string }>;
}[] = [
  { id: 'auto', label: 'Auto' },
  { id: 'phone', label: 'Phone', icon: Smartphone },
  { id: 'laptop', label: 'Laptop', icon: Laptop },
];

/**
 * Reusable 3-dot overflow menu button for portal headers.
 * Keeps secondary actions, theme, and layout controls one tap away with large
 * touch targets and full keyboard / outside-click dismissal.
 */
export const MoreMenuButton: React.FC<MoreMenuButtonProps> = ({
  items,
  showPreferences = true,
  compact = false,
  label = 'More options',
}) => {
  const {
    themePreference,
    setThemePreference,
    themePalette,
    setPreviewPalette,
    currentUser,
    updateOwnGender,
    layoutMode,
    setLayoutMode,
  } = useCanteen();
  const [open, setOpen] = useState(false);

  const handleSelectAccent = (nextPalette: ThemePalette) => {
    setPreviewPalette(nextPalette);
    if (currentUser) {
      void updateOwnGender(nextPalette === 'rose' ? 'female' : 'male').catch(() => {
        // Keep visual preview if network save temporarily fails
      });
    }
  };
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        data-testid="more-menu-button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`mac-pill-inactive inline-flex items-center justify-center rounded-xl text-slate-700 transition-colors cursor-pointer hover:text-slate-900 dark:text-slate-200 dark:hover:text-white ${
          compact ? 'h-9 w-9' : 'h-9 w-9'
        } ${open ? 'more-menu-open ring-2 ring-[#0d0d0e]/25 dark:ring-white/30' : ''}`}
      >
        <MoreVertical className="h-4 w-4" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={label}
          className="mac-glass-card absolute right-0 top-full z-50 mt-2 w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl p-1.5 shadow-xl"
        >
          {items.length > 0 && (
            <div className="space-y-0.5">
              {items.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOpen(false);
                      item.onSelect();
                    }}
                    className={`flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-sm font-semibold transition-colors cursor-pointer ${
                      item.danger
                        ? 'text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50'
                        : 'text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800/80'
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          item.danger ? 'text-rose-500 dark:text-rose-400' : 'text-canteen-accent'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.badge && (
                      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {showPreferences && (
            <div
              className={`${
                items.length > 0 ? 'mt-1.5 border-t border-slate-200/80 pt-2 dark:border-white/10' : ''
              } space-y-2 px-1.5 pb-1`}
            >
              <div>
                <p className="mb-1 px-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Theme
                </p>
                <div className="grid grid-cols-3 gap-1">
                  {THEME_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const active = themePreference === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        onClick={() => setThemePreference(opt.id)}
                        className={`inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl px-1.5 text-[11px] font-semibold cursor-pointer ${
                          active
                            ? 'mac-pill-active'
                            : 'mac-pill-inactive text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <p className="mb-1 px-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Accent
                </p>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={themePalette === 'mono'}
                    onClick={() => handleSelectAccent('mono')}
                    className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-2 text-[11px] font-semibold cursor-pointer ${
                      themePalette === 'mono'
                        ? 'mac-pill-active'
                        : 'mac-pill-inactive text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-2.5 w-2.5 rounded-full ${
                        themePalette === 'mono'
                          ? 'bg-white dark:bg-[#09090b]'
                          : 'bg-[#0d0d0e] dark:bg-[#f4f4f5]'
                      }`}
                    />
                    <span>B&amp;W Bold</span>
                  </button>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={themePalette === 'rose'}
                    onClick={() => handleSelectAccent('rose')}
                    className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl px-2 text-[11px] font-semibold cursor-pointer ${
                      themePalette === 'rose'
                        ? 'mac-pill-active'
                        : 'mac-pill-inactive text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-2.5 w-2.5 rounded-full ${
                        themePalette === 'rose'
                          ? 'bg-white dark:bg-[#09090b]'
                          : 'bg-[#c93b6b] dark:bg-[#ec7fa4]'
                      }`}
                    />
                    <span>Pink Accent</span>
                  </button>
                </div>
              </div>

              <div>
                <p className="mb-1 px-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Layout
                </p>
                <div className="grid grid-cols-3 gap-1">
                  {LAYOUT_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const active = layoutMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={active}
                        onClick={() => setLayoutMode(opt.id)}
                        className={`inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl px-1.5 text-[11px] font-semibold cursor-pointer ${
                          active
                            ? 'mac-pill-active'
                            : 'mac-pill-inactive text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {Icon && <Icon className="h-3.5 w-3.5 shrink-0" />}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
