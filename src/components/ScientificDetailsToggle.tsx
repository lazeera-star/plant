import React, { useEffect, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp } from 'lucide-react';
import { getScientificDetailsExplanation } from '../lib/botanicalPlainLanguage';
import type { SupportedLanguage } from '../types';
import { MobileBottomSheet } from './MobileBottomSheet';

interface ScientificDetailsToggleProps {
  commonName?: string | null;
  scientificName?: string | null;
  family?: string | null;
  language: SupportedLanguage;
  compact?: boolean;
  defaultOpen?: boolean;
}

export const ScientificDetailsToggle: React.FC<ScientificDetailsToggleProps> = ({
  commonName,
  scientificName,
  family,
  language,
  compact = false,
  defaultOpen = false,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  const [isMobileViewport, setIsMobileViewport] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 639px)').matches
      : false,
  );
  const isHi = language === 'hi';

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 639px)');
    const sync = () => setIsMobileViewport(mq.matches);
    sync();
    mq.addEventListener('change', sync);
    return () => mq.removeEventListener('change', sync);
  }, []);

  const details = getScientificDetailsExplanation({
    commonName,
    scientificName,
    family,
    language,
  });

  const buttonLabel = isHi
    ? 'सरल अर्थ / वैज्ञानिक नाम'
    : 'Simple meaning / Scientific name';

  const detailsBody = (
    <div className="space-y-2.5 text-xs">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
          {isHi ? 'वैज्ञानिक (लैटिन) नाम' : 'Scientific (Latin) Name'}
        </span>
        <span className="font-medium italic text-stone-900 dark:text-stone-100">
          {details.scientificName}
        </span>
      </div>

      <p className="text-stone-700 dark:text-stone-300 leading-relaxed">
        {details.nameMeaning}
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-stone-200/70 dark:border-stone-700/70">
        <div>
          <span className="block text-[11px] font-semibold text-stone-500 dark:text-stone-400">
            {isHi ? 'पौधे का परिवार' : 'Plant Family'}
          </span>
          <span className="text-stone-800 dark:text-stone-200">{details.familyLabel}</span>
        </div>
        <div>
          <span className="block text-[11px] font-semibold text-stone-500 dark:text-stone-400">
            {isHi ? 'मूल स्थान (Origin)' : 'Where It Comes From'}
          </span>
          <span className="text-stone-800 dark:text-stone-200">{details.originLabel}</span>
        </div>
      </div>

      <p className="text-[11px] text-emerald-800 dark:text-emerald-300 pt-1 leading-relaxed">
        {details.beginnerNote}
      </p>
    </div>
  );

  return (
    <div
      className={compact ? 'mt-1.5' : 'mt-2.5'}
      onClick={(e) => {
        // Prevent card-level click navigation when toggling details inside clickable cards
        e.stopPropagation();
      }}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        aria-expanded={open}
        className={`inline-flex items-center gap-1.5 text-left font-medium transition-colors text-emerald-700 hover:text-emerald-800 dark:text-emerald-400 dark:hover:text-emerald-300 min-h-[44px] sm:min-h-[36px] py-1.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
          compact ? 'text-xs' : 'text-xs sm:text-sm'
        }`}
      >
        <BookOpen className="w-3.5 h-3.5 shrink-0 opacity-80" />
        <span>{buttonLabel}</span>
        {open ? (
          <ChevronUp className="w-3.5 h-3.5 shrink-0" />
        ) : (
          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
        )}
      </button>

      {isMobileViewport ? (
        <MobileBottomSheet
          open={open}
          onClose={() => setOpen(false)}
          title={commonName?.trim() || buttonLabel}
          subtitle={buttonLabel}
        >
          <div className="rounded-xl bg-white dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830] p-3.5">
            {detailsBody}
          </div>
        </MobileBottomSheet>
      ) : (
        open && (
          <div className="mt-2 rounded-xl bg-stone-50 dark:bg-stone-800/70 px-3.5 py-3 border border-stone-200/80 dark:border-stone-700/80">
            {detailsBody}
          </div>
        )
      )}
    </div>
  );
};
