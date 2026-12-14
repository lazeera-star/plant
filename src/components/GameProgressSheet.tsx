import React, { useState } from 'react';
import {
  Check,
  Coins,
  Flame,
  Lock,
  Music,
  Palette,
  Plane,
  ShieldCheck,
  Stamp,
  X,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  COSMETIC_CATALOG,
  LEVEL_DEFINITIONS,
  type BadgeStatus,
  type CosmeticCategory,
  type GardenThemeId,
  type LevelProgressInfo,
  type StampFrameId,
  type StreakSummary,
  type WeeklyRecapSummary,
} from '../lib/gameEngine';
import { play, type SoundPackId } from '../lib/sound';
import type { SupportedLanguage } from '../types';
import { BadgesGrid } from './BadgesGrid';
import { WeeklyRecapCard } from './WeeklyRecapCard';

interface GameProgressSheetProps {
  open: boolean;
  onClose: () => void;
  language: SupportedLanguage;
  levelInfo: LevelProgressInfo;
  coins: number;
  streak: StreakSummary;
  badges: BadgeStatus[];
  weeklyRecap: WeeklyRecapSummary;
  unlockedCosmetics: string[];
  equippedTheme: GardenThemeId;
  equippedFrame: StampFrameId;
  equippedSoundPack: SoundPackId;
  onToggleVacationMode: () => boolean;
  onSelectOrUnlockCosmetic: (
    cosmeticId: string,
  ) => 'equipped' | 'unlocked_and_equipped' | 'insufficient_coins' | 'not_found';
}

export const GameProgressSheet: React.FC<GameProgressSheetProps> = ({
  open,
  onClose,
  language,
  levelInfo,
  coins,
  streak,
  badges,
  weeklyRecap,
  unlockedCosmetics,
  equippedTheme,
  equippedFrame,
  equippedSoundPack,
  onToggleVacationMode,
  onSelectOrUnlockCosmetic,
}) => {
  const isHi = language === 'hi';
  const reduceMotion = useReducedMotion();
  const [cosmeticTab, setCosmeticTab] = useState<CosmeticCategory>('theme');
  const [shopNotice, setShopNotice] = useState<string | null>(null);

  const visibleCosmetics = COSMETIC_CATALOG.filter((c) => c.category === cosmeticTab);

  const isEquipped = (id: string, category: CosmeticCategory) => {
    if (category === 'theme') return equippedTheme === id;
    if (category === 'frame') return equippedFrame === id;
    return equippedSoundPack === id;
  };

  const handleCosmeticClick = (id: string, category: CosmeticCategory, label: string) => {
    const result = onSelectOrUnlockCosmetic(id);
    if (result === 'unlocked_and_equipped') {
      play(category === 'sound_pack' ? 'levelUp' : 'coin');
      setShopNotice(
        isHi ? `“${label}” अनलॉक और लागू किया गया!` : `Unlocked & equipped “${label}”!`,
      );
    } else if (result === 'equipped') {
      play(category === 'sound_pack' ? 'taskDone' : 'tap');
      setShopNotice(isHi ? `“${label}” लागू किया गया।` : `Equipped “${label}”.`);
    } else if (result === 'insufficient_coins') {
      play('error');
      setShopNotice(
        isHi
          ? 'पौधों की नियमित देखभाल करके और कॉइन कमाएँ।'
          : 'Complete a few more plant care tasks to earn enough coins.',
      );
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={isHi ? 'बगीचा प्रगति और पुरस्कार' : 'Garden progress and rewards'}
          data-testid="game-progress-sheet"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 28 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 24 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="w-full sm:max-w-2xl rounded-t-3xl sm:rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl"
          >
            {/* Header */}
            <div className="shrink-0 px-5 pt-4 pb-3 border-b border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="font-display text-xl font-semibold text-[#123524] dark:text-[#F3EFE6] truncate">
                  {isHi ? 'आपकी बगीचा यात्रा' : 'Your Garden Journey'}
                </h2>
                <p className="text-xs text-[#526057] dark:text-[#9BB39E]">
                  {isHi
                    ? 'लेवल, स्ट्रीक, बैज और कॉइन से अनलॉक होने वाले कॉस्मेटिक्स'
                    : 'Levels, streaks, badges, and coin-only cosmetics'}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={isHi ? 'बंद करें' : 'Close'}
                className="inline-flex items-center justify-center rounded-xl border border-[#DED7C6] dark:border-[#2A3830] text-[#123524] dark:text-[#F3EFE6] hover:bg-[#E4EAD9]/60 dark:hover:bg-[#223028] min-h-[48px] min-w-[48px] shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 pb-safe space-y-5">
              {/* Level + XP + Coins Summary */}
              <section className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-mono-tabular font-semibold text-[#355342] dark:text-[#A9CBB2]">
                      {isHi ? `लेवल ${levelInfo.level}` : `Level ${levelInfo.level}`}
                    </p>
                    <h3 className="font-display text-2xl font-bold text-[#123524] dark:text-[#F3EFE6]">
                      {isHi ? levelInfo.titleHi : levelInfo.titleEn}
                    </h3>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="rounded-xl bg-[#F9E8B2] dark:bg-[#2B2514] border border-[#E6CE82] dark:border-[#4A3F1F] px-3 py-2 inline-flex items-center gap-1.5 text-xs font-bold text-[#3D2E06] dark:text-[#F6DC8C] font-mono-tabular">
                      <Coins className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>{coins}</span>
                    </div>
                    <div
                      data-testid="progress-sheet-streak"
                      className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] border border-[#C26A4A]/35 px-3 py-2 inline-flex items-center gap-1.5 text-xs font-bold text-[#9A3412] dark:text-[#FCD34D] font-mono-tabular"
                    >
                      <Flame className="w-4 h-4 shrink-0 text-[#C26A4A] dark:text-[#FBBF24]" aria-hidden="true" />
                      <span>
                        {streak.currentStreak} {isHi ? 'दिन' : streak.currentStreak === 1 ? 'day' : 'days'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-mono-tabular text-[#526057] dark:text-[#B9C5BD]">
                    <span>{levelInfo.totalXp} XP</span>
                    <span>
                      {levelInfo.isMaxLevel
                        ? isHi
                          ? 'सर्वोच्च लेवल प्राप्त!'
                          : 'Highest title reached!'
                        : isHi
                        ? `अगले लेवल के लिए ${levelInfo.xpNeededForNext} XP`
                        : `${levelInfo.xpNeededForNext} XP to next level`}
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-[#E4EAD9] dark:bg-[#223028] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#123524] dark:bg-[#73A37E] transition-all duration-300"
                      style={{ width: `${levelInfo.progressPct}%` }}
                    />
                  </div>
                </div>

                {/* Level Ladder */}
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 pt-1">
                  {LEVEL_DEFINITIONS.map((lvl) => {
                    const reached = levelInfo.level >= lvl.level;
                    return (
                      <div
                        key={lvl.level}
                        className={`rounded-xl px-2 py-1.5 text-center border text-[10px] ${
                          reached
                            ? 'border-[#123524]/30 bg-[#E4EAD9]/80 dark:bg-[#223028] text-[#123524] dark:text-[#D9E5DC] font-semibold'
                            : 'border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8]/60 dark:bg-[#111714] text-[#6B7A71]'
                        }`}
                      >
                        <div className="font-mono-tabular">L{lvl.level}</div>
                        <div className="truncate">{isHi ? lvl.titleHi : lvl.titleEn}</div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Streak Protection: 1 Free Rest Day / Week + Vacation Mode */}
              <section className="rounded-2xl border border-[#CBD5BC] dark:border-[#2C3E34] bg-[#E4EAD9]/60 dark:bg-[#1C2922] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <p className="text-sm font-semibold text-[#123524] dark:text-[#F3EFE6] inline-flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{isHi ? 'स्ट्रीक सुरक्षा (तनाव-मुक्त)' : 'Gentle Streak Protection'}</span>
                  </p>
                  <p className="text-xs text-[#355342] dark:text-[#B9CEBE] leading-relaxed">
                    {isHi
                      ? `हर सप्ताह 1 मुफ़्त विश्राम दिन शामिल है (${streak.restDayUsedThisWeek ? 'इस सप्ताह उपयोग हुआ' : 'इस सप्ताह उपलब्ध'})। छुट्टी मोड आपकी स्ट्रीक को सुरक्षित रखता है।`
                      : `Includes 1 free rest day every week (${streak.restDayUsedThisWeek ? 'used this week' : 'available this week'}). Turn on Vacation Mode anytime to protect your streak.`}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={streak.vacationMode}
                  data-testid="vacation-mode-toggle"
                  onClick={onToggleVacationMode}
                  className={`shrink-0 inline-flex items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold min-h-[48px] transition-colors ${
                    streak.vacationMode
                      ? 'border-[#123524] bg-[#123524] text-[#F7F3E8]'
                      : 'border-[#123524]/30 dark:border-[#9BB39E]/35 bg-white dark:bg-[#141E18] text-[#123524] dark:text-[#D9E5DC]'
                  }`}
                >
                  <Plane className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {streak.vacationMode
                      ? isHi
                        ? 'छुट्टी मोड चालू'
                        : 'Vacation Mode On'
                      : isHi
                      ? 'छुट्टी मोड'
                      : 'Vacation Mode'}
                  </span>
                </button>
              </section>

              {/* Weekly Recap */}
              <WeeklyRecapCard recap={weeklyRecap} streak={streak} language={language} />

              {/* Badges Grid */}
              <BadgesGrid badges={badges} language={language} compact />

              {/* Cosmetic Unlocks (Coins Only — Themes, Stamp Frames, Sound Packs) */}
              <section
                aria-label={isHi ? 'कॉस्मेटिक अनलॉक' : 'Cosmetic unlocks'}
                className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-base sm:text-lg font-semibold text-[#123524] dark:text-[#F3EFE6]">
                      {isHi ? 'बगीचा कॉस्मेटिक्स' : 'Garden Cosmetics'}
                    </h3>
                    <p className="text-xs text-[#526057] dark:text-[#9BB39E]">
                      {isHi
                        ? 'सिर्फ देखभाल कॉइन से अनलॉक करें — कोई असली पैसे नहीं।'
                        : 'Unlock themes, stamp frames, and sound packs with earned coins only.'}
                    </p>
                  </div>
                  <span className="font-mono-tabular text-xs font-semibold text-[#3D2E06] dark:text-[#F6DC8C] bg-[#F9E8B2] dark:bg-[#2B2514] px-2.5 py-1 rounded-lg">
                    {coins} {isHi ? 'कॉइन' : 'coins'}
                  </span>
                </div>

                {/* Category Tabs */}
                <div
                  role="tablist"
                  className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#F7F3E8] dark:bg-[#111714] p-1"
                >
                  {(
                    [
                      { id: 'theme', labelEn: 'Themes', labelHi: 'थीम', icon: Palette },
                      { id: 'frame', labelEn: 'Frames', labelHi: 'फ़्रेम', icon: Stamp },
                      { id: 'sound_pack', labelEn: 'Sounds', labelHi: 'ध्वनि', icon: Music },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon;
                    const active = cosmeticTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setCosmeticTab(tab.id);
                          setShopNotice(null);
                        }}
                        className={`inline-flex items-center justify-center gap-1 sm:gap-1.5 rounded-lg px-2 sm:px-3 py-2 text-xs font-semibold min-h-[48px] transition-colors ${
                          active
                            ? 'bg-[#123524] text-[#F7F3E8]'
                            : 'text-[#526057] dark:text-[#B9C5BD] hover:text-[#123524] dark:hover:text-[#F3EFE6]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>{isHi ? tab.labelHi : tab.labelEn}</span>
                      </button>
                    );
                  })}
                </div>

                {shopNotice && (
                  <p
                    role="status"
                    aria-live="polite"
                    className="text-xs font-medium text-[#123524] dark:text-[#A9CBB2] bg-[#E4EAD9]/70 dark:bg-[#223028] rounded-xl px-3 py-2"
                  >
                    {shopNotice}
                  </p>
                )}

                <div className="grid sm:grid-cols-3 gap-2.5">
                  {visibleCosmetics.map((item) => {
                    const unlocked = unlockedCosmetics.includes(item.id) || item.cost === 0;
                    const equipped = isEquipped(item.id, item.category);
                    const label = isHi ? item.labelHi : item.labelEn;
                    const canAfford = coins >= item.cost;

                    return (
                      <button
                        key={item.id}
                        type="button"
                        data-sound="none"
                        onClick={() => handleCosmeticClick(item.id, item.category, label)}
                        className={`text-left rounded-2xl border p-3.5 flex flex-col justify-between gap-3 min-h-[120px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
                          equipped
                            ? 'border-[#123524] dark:border-[#98C3A4] bg-[#E4EAD9]/75 dark:bg-[#1E2E25]'
                            : 'border-[#DED7C6] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#141E18] hover:border-[#123524]/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            aria-hidden="true"
                            className="w-7 h-7 rounded-lg border border-black/15 shrink-0"
                            style={{ backgroundColor: item.previewSwatch }}
                          />
                          {equipped ? (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#123524] dark:text-[#98C3A4]">
                              <Check className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{isHi ? 'सक्रिय' : 'Active'}</span>
                            </span>
                          ) : unlocked ? (
                            <span className="text-[11px] font-semibold text-[#355342] dark:text-[#A9CBB2]">
                              {isHi ? 'लगाएँ' : 'Equip'}
                            </span>
                          ) : (
                            <span
                              className={`inline-flex items-center gap-1 font-mono-tabular text-[11px] font-semibold ${
                                canAfford
                                  ? 'text-[#3D2E06] dark:text-[#F6DC8C]'
                                  : 'text-[#6B7A71] dark:text-[#8A9D90]'
                              }`}
                            >
                              <Lock className="w-3 h-3" aria-hidden="true" />
                              <span>{item.cost}</span>
                            </span>
                          )}
                        </div>

                        <div className="space-y-0.5">
                          <p className="text-xs font-semibold text-[#123524] dark:text-[#F3EFE6]">
                            {label}
                          </p>
                          <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] leading-snug">
                            {isHi ? item.descHi : item.descEn}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
