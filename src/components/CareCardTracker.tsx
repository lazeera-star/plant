import React from 'react';
import { Coins, Sparkles, Stamp } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { CARE_CARD_SIZE, type CareCardState } from '../lib/careGamification';
import type { SupportedLanguage } from '../types';

interface CareCardTrackerProps {
  careCard: CareCardState;
  language: SupportedLanguage;
  recentCoinBurst: { id: number; coins: number; completedCard: boolean } | null;
}

export const CareCardTracker: React.FC<CareCardTrackerProps> = ({
  careCard,
  language,
  recentCoinBurst,
}) => {
  const isHi = language === 'hi';
  const reduceMotion = useReducedMotion();
  const filledCount = Math.max(0, Math.min(CARE_CARD_SIZE, careCard.stamps));
  const progressPct = Math.round((filledCount / CARE_CARD_SIZE) * 100);

  return (
    <section
      aria-label={isHi ? 'देखभाल स्टैम्प कार्ड' : 'Care Stamp Card'}
      className="relative rounded-2xl border border-[#D8DEC9] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-5 space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#E4EAD9] dark:bg-[#223028] flex items-center justify-center text-[#123524] dark:text-[#A9CBB2] shrink-0">
            <Stamp className="w-4.5 h-4.5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-base sm:text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {isHi ? 'देखभाल स्टैम्प कार्ड' : 'Botanical Care Card'}
              </h2>
              {careCard.completedCards > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md bg-[#E4EAD9] dark:bg-[#223028] px-2 py-0.5 text-[11px] font-semibold text-[#123524] dark:text-[#CFE1D2] font-mono-tabular">
                  {careCard.completedCards} {isHi ? 'कार्ड पूर्ण' : careCard.completedCards === 1 ? 'card full' : 'cards full'}
                </span>
              )}
            </div>
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
              {isHi
                ? 'हर बार पौधे को पानी देने पर 1 स्टैम्प और 10 कॉइन पाएँ · 12 पर बोनस!'
                : 'Earn 1 ink stamp & 10 coins each time you water · +25 bonus at 12 stamps'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 relative">
          <div className="rounded-xl bg-[#F7F3E8] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830] px-3 py-1.5 text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] font-mono-tabular">
            {filledCount} / {CARE_CARD_SIZE} {isHi ? 'स्टैम्प' : 'stamps'}
          </div>

          <div className="relative rounded-xl bg-[#F9E8B2] dark:bg-[#2B2514] border border-[#E6CE82] dark:border-[#4A3F1F] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-bold text-[#3D2E06] dark:text-[#F6DC8C] font-mono-tabular">
            <Coins className="w-3.5 h-3.5 shrink-0" />
            <span>{careCard.coins}</span>

            <AnimatePresence>
              {recentCoinBurst && (
                <motion.span
                  key={recentCoinBurst.id}
                  initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 6, scale: 0.85 }}
                  animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: -18, scale: 1.05 }}
                  exit={{ opacity: 0, y: -28 }}
                  transition={{ duration: 0.65, ease: 'easeOut' }}
                  className="pointer-events-none absolute -top-2 right-0 rounded-md bg-[#123524] px-2 py-0.5 text-[11px] font-bold text-[#F9E8B2] shadow-sm whitespace-nowrap"
                >
                  +{recentCoinBurst.coins}
                </motion.span>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* 12 Perforated Stamp Slots */}
      <div className="grid grid-cols-6 sm:grid-cols-12 gap-2">
        {Array.from({ length: CARE_CARD_SIZE }).map((_, idx) => {
          const filled = idx < filledCount;
          const isJustStamped = Boolean(recentCoinBurst && idx === filledCount - 1);
          return (
            <motion.div
              key={idx}
              initial={false}
              animate={
                isJustStamped && !reduceMotion
                  ? { scale: [1.35, 0.9, 1], rotate: [-8, 3, 0] }
                  : { scale: 1, rotate: 0 }
              }
              transition={{ type: 'spring', stiffness: 420, damping: 22 }}
              className={`h-11 rounded-xl border flex flex-col items-center justify-center text-[10px] font-mono-tabular transition-colors ${
                filled
                  ? 'border-[#123524]/40 bg-[#E4EAD9] dark:bg-[#22382B] text-[#123524] dark:text-[#D9E8DC] font-bold'
                  : 'border-dashed border-[#D3CDBB] dark:border-[#2F3F36] bg-[#F7F3E8]/70 dark:bg-[#111714]/60 text-[#7A877E]'
              }`}
              title={
                filled
                  ? isHi
                    ? `स्टैम्प ${idx + 1} पूर्ण`
                    : `Stamp ${idx + 1} earned`
                  : isHi
                  ? `स्टैम्प ${idx + 1}`
                  : `Slot ${idx + 1}`
              }
            >
              {filled ? (
                <Sparkles className="w-3.5 h-3.5 text-[#123524] dark:text-[#98C3A4]" />
              ) : (
                <span>{idx + 1}</span>
              )}
            </motion.div>
          );
        })}
      </div>

      <div className="flex items-center justify-between text-[11px] text-[#526057] dark:text-[#9BB39E]">
        <span>
          {filledCount === 0 && careCard.completedCards > 0
            ? isHi
              ? 'नया कार्ड शुरू! पिछला कार्ड पूरा करने पर +25 बोनस मिला।'
              : 'Fresh card unlocked! +25 bonus coins awarded for completing your last card.'
            : isHi
            ? `कार्ड प्रगति: ${progressPct}%`
            : `Card progress: ${progressPct}%`}
        </span>
        <span className="font-mono-tabular">
          {CARE_CARD_SIZE - filledCount} {isHi ? 'बाकी' : 'to bonus'}
        </span>
      </div>
    </section>
  );
};
