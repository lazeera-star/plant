import React from 'react';
import { Award, Calendar, Flame, Sparkles, Stamp } from 'lucide-react';
import type { StreakSummary, WeeklyRecapSummary } from '../lib/gameEngine';
import type { SupportedLanguage } from '../types';

interface WeeklyRecapCardProps {
  recap: WeeklyRecapSummary;
  streak: StreakSummary;
  language: SupportedLanguage;
}

export const WeeklyRecapCard: React.FC<WeeklyRecapCardProps> = ({
  recap,
  streak,
  language,
}) => {
  const isHi = language === 'hi';

  return (
    <section
      aria-label={isHi ? 'साप्ताहिक बगीचा सारांश' : 'Weekly garden recap'}
      data-testid="weekly-recap-card"
      className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-5 space-y-3 sm:space-y-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-[#123524] dark:text-[#A9CBB2] shrink-0" aria-hidden="true" />
          <h3 className="font-display text-base sm:text-lg font-semibold text-[#123524] dark:text-[#F3EFE6]">
            {isHi ? 'इस सप्ताह का बगीचा सारांश' : 'Your 7-Day Garden Recap'}
          </h3>
        </div>
        <span className="font-mono-tabular text-[11px] text-[#526057] dark:text-[#9BB39E]">
          {recap.weekStartDate} – {recap.weekEndDate}
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
        <div className="rounded-xl bg-[#F7F3E8] dark:bg-[#111714] p-2.5 sm:p-3">
          <p className="text-[11px] text-[#526057] dark:text-[#9BB39E] inline-flex items-center gap-1">
            <Sparkles className="w-3.5 h-3.5 text-[#123524] dark:text-[#A9CBB2]" aria-hidden="true" />
            <span>{isHi ? 'अर्जित XP' : 'XP earned'}</span>
          </p>
          <p className="mt-1 font-mono-tabular text-lg font-bold text-[#123524] dark:text-[#F3EFE6]">
            +{recap.xpEarned}
          </p>
        </div>

        <div className="rounded-xl bg-[#F7F3E8] dark:bg-[#111714] p-3">
          <p className="text-[11px] text-[#526057] dark:text-[#9BB39E] inline-flex items-center gap-1">
            <Stamp className="w-3.5 h-3.5 text-[#123524] dark:text-[#A9CBB2]" aria-hidden="true" />
            <span>{isHi ? 'स्टैम्प मिले' : 'Stamps'}</span>
          </p>
          <p className="mt-1 font-mono-tabular text-lg font-bold text-[#123524] dark:text-[#F3EFE6]">
            {recap.stampsCollected}
          </p>
        </div>

        <div className="rounded-xl bg-[#F7F3E8] dark:bg-[#111714] p-3">
          <p className="text-[11px] text-[#526057] dark:text-[#9BB39E] inline-flex items-center gap-1">
            <Award className="w-3.5 h-3.5 text-[#123524] dark:text-[#A9CBB2]" aria-hidden="true" />
            <span>{isHi ? 'बैज' : 'Badges'}</span>
          </p>
          <p className="mt-1 font-mono-tabular text-lg font-bold text-[#123524] dark:text-[#F3EFE6]">
            {recap.badgesUnlockedCount}/{recap.totalBadgesCount}
          </p>
        </div>

        <div className="rounded-xl bg-[#F9E8B2]/75 dark:bg-[#2B2514] p-3">
          <p className="text-[11px] text-[#5A4304] dark:text-[#F6DC8C] inline-flex items-center gap-1">
            <Flame className="w-3.5 h-3.5 text-[#B45309] dark:text-[#FBBF24]" aria-hidden="true" />
            <span>{isHi ? 'लगातार दिन' : 'Streak'}</span>
          </p>
          <p className="mt-1 font-mono-tabular text-lg font-bold text-[#3D2E06] dark:text-[#FAF0CB]">
            {streak.currentStreak} {isHi ? 'दिन' : streak.currentStreak === 1 ? 'day' : 'days'}
          </p>
        </div>
      </div>

      <p className="text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
        {recap.tasksCompleted > 0
          ? isHi
            ? `आपने इस सप्ताह ${recap.tasksCompleted} देखभाल कार्य पूरे किए — बढ़िया लय बनी हुई है!`
            : `You completed ${recap.tasksCompleted} plant care action${recap.tasksCompleted === 1 ? '' : 's'} this week — lovely steady rhythm!`
          : isHi
          ? 'आज किसी भी पौधे को पानी देकर या स्कैन करके अपने सप्ताह के पहले XP अर्जित करें।'
          : 'Water a due plant or scan a leaf today to earn your first XP and stamp of the week.'}
      </p>
    </section>
  );
};
