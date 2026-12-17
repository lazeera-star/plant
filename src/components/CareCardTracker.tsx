import React from 'react';
import { Coins, Flame, Sparkles, Stamp } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { CARE_CARD_SIZE, type CareCardState } from '../lib/careGamification';
import type { StreakSummary } from '../lib/gameEngine';
import type { SupportedLanguage } from '../types';

interface CareCardTrackerProps {
  careCard: CareCardState;
  language: SupportedLanguage;
  recentCoinBurst: { id: number; coins: number; xp?: number; completedCard: boolean } | null;
  goalStampsCurrent?: number;
  completedAlbums?: number;
  coinsOverride?: number;
  streak?: StreakSummary;
}

export const CareCardTracker: React.FC<CareCardTrackerProps> = ({
  careCard,
  language,
  recentCoinBurst,
  goalStampsCurrent,
  completedAlbums,
  coinsOverride,
  streak,
}) => {
  const isHi = language === 'hi';
  const reduceMotion = useReducedMotion();
  const usesDailyGoalStamps = typeof goalStampsCurrent === 'number';
  const rawStamps = usesDailyGoalStamps ? goalStampsCurrent : careCard.stamps;
  const filledCount = Math.max(0, Math.min(CARE_CARD_SIZE, rawStamps));
  const fullAlbums = typeof completedAlbums === 'number' ? completedAlbums : careCard.completedCards;
  const displayedCoins = typeof coinsOverride === 'number' ? coinsOverride : careCard.coins;
  const progressPct = Math.round((filledCount / CARE_CARD_SIZE) * 100);

  return (
    <section
      aria-label={isHi ? 'देखभाल स्टैम्प कार्ड' : 'Care Stamp Card'}
      data-testid="care-card-tracker"
      className="relative rounded-2xl border border-[#D8DEC9] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-5 space-y-3 sm:space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#E4EAD9] dark:bg-[#223028] flex items-center justify-center text-[#123524] dark:text-[#A9CBB2] shrink-0">
            <Stamp className="w-4.5 h-4.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-base sm:text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {usesDailyGoalStamps
                  ? isHi
                    ? 'दैनिक लक्ष्य स्टैम्प एल्बम'
                    : 'Daily Goal Stamp Album'
                  : isHi
                  ? 'देखभाल स्टैम्प कार्ड'
                  : 'Botanical Care Card'}
              </h2>
              {fullAlbums > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md bg-[#E4EAD9] dark:bg-[#223028] px-2 py-0.5 text-[11px] font-semibold text-[#123524] dark:text-[#CFE1D2] font-mono-tabular">
                  {fullAlbums}{' '}
                  {isHi ? 'कार्ड पूर्ण' : fullAlbums === 1 ? 'album full' : 'albums full'}
                </span>
              )}
            </div>
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
              {usesDailyGoalStamps
                ? isHi
                  ? 'जिस दिन आज के सभी काम पूरे हों, 1 स्टैम्प पाएँ · 12 स्टैम्प पर एल्बम पूरा!'
                  : 'Earn 1 stamp each day you complete today’s tasks · 12 stamps fills a page!'
                : isHi
                ? 'हर बार पौधे को पानी देने पर 1 स्टैम्प और 10 कॉइन पाएँ · 12 पर बोनस!'
                : 'Earn 1 ink stamp & 10 coins each time you water · +25 bonus at 12 stamps'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 relative">
          {streak && (
            <div
              data-testid="care-card-streak-badge"
              className="rounded-xl bg-[#FDF2EE] dark:bg-[#2F1E18] border border-[#E5B8A4] dark:border-[#4F2D21] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-bold text-[#9A3412] dark:text-[#F8B49A] font-mono-tabular"
            >
              <Flame className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {streak.currentStreak} {isHi ? 'दिन' : streak.currentStreak === 1 ? 'day' : 'days'}
              </span>
            </div>
          )}

          <div className="rounded-xl bg-[#F7F3E8] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830] px-3 py-1.5 text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] font-mono-tabular">
            {filledCount} / {CARE_CARD_SIZE} {isHi ? 'स्टैम्प' : 'stamps'}
          </div>

          <div className="relative rounded-xl bg-[#F9E8B2] dark:bg-[#2B2514] border border-[#E6CE82] dark:border-[#4A3F1F] px-3 py-1.5 inline-flex items-center gap-1.5 text-xs font-bold text-[#3D2E06] dark:text-[#F6DC8C] font-mono-tabular">
            <Coins className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{displayedCoins}</span>

            <AnimatePresence>
              {recentCoinBurst && (
                <motion.span
                  key={recentCoinBurst.id}
                  initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: 6, scale: 0.85 }}
                  animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: -18, scale: 1.05 }}
                  exit={{ opacity: 0, y: reduceMotion ? 0 : -28 }}
                  transition={{ duration: 0.65, ease: 'easeOut' }}
                  className="pointer-events-none absolute -top-2 right-0 rounded-md bg-[#123524] px-2 py-0.5 text-[11px] font-bold text-[#F9E8B2] shadow-sm whitespace-nowrap"
                >
                  {recentCoinBurst.xp ? `+${recentCoinBurst.xp} XP · ` : ''}+{recentCoinBurst.coins}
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

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#526057] dark:text-[#9BB39E]">
        <span>
          {filledCount === 0 && fullAlbums > 0
            ? isHi
              ? 'नया पृष्ठ शुरू! पिछला 12-स्टैम्प एल्बम पूरा हुआ।'
              : 'Fresh page unlocked! Your previous 12-stamp page is complete.'
            : isHi
            ? `एल्बम प्रगति: ${progressPct}%`
            : `Album progress: ${progressPct}%`}
          {streak?.vacationMode
            ? isHi
              ? ' · अवकाश मोड सक्रिय (स्ट्रिक सुरक्षित)'
              : ' · Vacation mode active (streak protected)'
            : streak && !streak.restDayUsedThisWeek
            ? isHi
              ? ' · इस सप्ताह 1 मुफ़्त विश्राम दिन उपलब्ध'
              : ' · 1 free rest day available this week'
            : ''}
        </span>
        <span className="font-mono-tabular">
          {Math.max(0, CARE_CARD_SIZE - filledCount)} {isHi ? 'बाकी' : 'to full page'}
        </span>
      </div>
    </section>
  );
};

