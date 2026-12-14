import React from 'react';
import {
  Camera,
  CheckCircle2,
  Flame,
  HeartHandshake,
  Leaf,
  Sprout,
  Stethoscope,
  Sunrise,
  Trophy,
} from 'lucide-react';
import type { BadgeId, BadgeStatus } from '../lib/gameEngine';
import type { SupportedLanguage } from '../types';

interface BadgesGridProps {
  badges: BadgeStatus[];
  language: SupportedLanguage;
  compact?: boolean;
}

function BadgeIcon({ id, className }: { id: BadgeId; className?: string }) {
  switch (id) {
    case 'first_plant':
      return <Sprout className={className} aria-hidden="true" />;
    case 'first_scan':
      return <Camera className={className} aria-hidden="true" />;
    case 'streak_7':
      return <Flame className={className} aria-hidden="true" />;
    case 'streak_30':
      return <Trophy className={className} aria-hidden="true" />;
    case 'early_bird':
      return <Sunrise className={className} aria-hidden="true" />;
    case 'plant_doctor':
      return <Stethoscope className={className} aria-hidden="true" />;
    case 'collector_10':
      return <Leaf className={className} aria-hidden="true" />;
    case 'good_neighbor':
      return <HeartHandshake className={className} aria-hidden="true" />;
  }
}

export const BadgesGrid: React.FC<BadgesGridProps> = ({
  badges,
  language,
  compact = false,
}) => {
  const isHi = language === 'hi';
  const unlockedCount = badges.filter((b) => b.unlocked).length;

  return (
    <section
      aria-label={isHi ? 'उपलब्धि बैज' : 'Garden badges'}
      data-testid="badges-grid"
      className="space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-base sm:text-lg font-semibold text-[#123524] dark:text-[#F3EFE6]">
          {isHi ? 'बगीचा बैज' : 'Garden Badges'}
        </h3>
        <span className="font-mono-tabular text-xs font-semibold text-[#355342] dark:text-[#A9CBB2]">
          {unlockedCount} / {badges.length} {isHi ? 'अर्जित' : 'earned'}
        </span>
      </div>

      <div
        className={`grid gap-2.5 ${
          compact ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
        }`}
      >
        {badges.map((badge) => (
          <div
            key={badge.id}
            data-testid={`badge-card-${badge.id}`}
            data-unlocked={badge.unlocked ? 'true' : 'false'}
            className={`rounded-2xl border p-3.5 flex flex-col justify-between gap-2.5 transition-colors ${
              badge.unlocked
                ? 'border-[#123524]/30 dark:border-[#98C3A4]/35 bg-[#E4EAD9]/75 dark:bg-[#1E2E25]'
                : 'border-[#DED7C6] dark:border-[#2A3830] bg-white/80 dark:bg-[#161E19] opacity-85'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  badge.unlocked
                    ? 'bg-[#123524] text-[#F9E8B2]'
                    : 'bg-[#F7F3E8] dark:bg-[#111714] text-[#6B7A71] dark:text-[#8A9D90]'
                }`}
              >
                <BadgeIcon id={badge.id} className="w-4.5 h-4.5" />
              </div>

              {badge.unlocked && (
                <CheckCircle2
                  className="w-4 h-4 text-[#123524] dark:text-[#98C3A4] shrink-0 mt-0.5"
                  aria-label={isHi ? 'अर्जित' : 'Unlocked'}
                />
              )}
            </div>

            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] truncate">
                {isHi ? badge.titleHi : badge.titleEn}
              </p>
              <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] leading-snug line-clamp-2">
                {isHi ? badge.descHi : badge.descEn}
              </p>
            </div>

            <p className="font-mono-tabular text-[10px] font-semibold text-[#355342] dark:text-[#A9CBB2]">
              {isHi ? badge.progressLabelHi : badge.progressLabelEn}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
};
