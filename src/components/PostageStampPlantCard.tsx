import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Droplets,
  GripVertical,
  History,
  Info,
  Loader2,
  MapPin,
  Sparkles,
  Sprout,
  Sun,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { getDisplayCommonName, getPlainLanguageCareGuide } from '../lib/botanicalPlainLanguage';
import {
  getWateringCountdown,
  ROOM_FILTER_OPTIONS,
  roomFilterToDefaultLocation,
  type RoomFilterId,
} from '../lib/careGamification';
import {
  evaluateLocationLightFit,
  inferLightNeedFromText,
  LIGHT_LEVEL_LABELS,
} from '../lib/homeLocations';
import { getLocalizedAdjustmentReason } from '../lib/smartWateringEngine';
import type { SupabasePlantRow } from '../lib/supabase';
import { formatDateTime12h, formatTime12h } from '../lib/timeFormat';
import type { CareTask, Plant, PlantCareProfile, PlantHealthEntry, SupportedLanguage } from '../types';
import type { PlantImageCacheMeta } from '../hooks/useSupabasePlantify';
import { ExplainSimplyButton } from './ExplainSimplyButton';
import { MobileBottomSheet } from './MobileBottomSheet';
import { PlantImage } from './PlantImage';
import { isUserOwnedPhotoRef } from '../lib/plantPhotoStorage';
import { ScientificDetailsToggle } from './ScientificDetailsToggle';

interface PostageStampPlantCardProps {
  plant: Plant;
  rawRow?: SupabasePlantRow;
  careProfile?: PlantCareProfile;
  careTask?: CareTask;
  healthEntries?: PlantHealthEntry[];
  todayStr: string;
  language: SupportedLanguage;
  wateringBusy?: boolean;
  /** Render a prominent full-width watering or sunlight care status badge (used in Collection View) */
  prominentCareBadge?: boolean;
  onWaterPlant: (plantId: string, displayName: string) => Promise<void>;
  onOpenFullProfile: (plantId: string) => void;
  onReassignRoom: (plantId: string, nextRoomLabel: string) => void;
  onCachePlantImage?: (plantId: string, imageUrl: string, meta?: PlantImageCacheMeta) => void;
  onDragStartPlant?: (plantId: string) => void;
  onDragEndPlant?: () => void;
}

export const PostageStampPlantCard: React.FC<PostageStampPlantCardProps> = ({
  plant,
  rawRow,
  careProfile,
  careTask,
  healthEntries = [],
  todayStr,
  language,
  wateringBusy = false,
  prominentCareBadge = false,
  onWaterPlant,
  onOpenFullProfile,
  onReassignRoom,
  onCachePlantImage,
  onDragStartPlant,
  onDragEndPlant,
}) => {
  const isHi = language === 'hi';
  const reduceMotion = useReducedMotion();
  const backFaceId = useId();

  const [flipped, setFlipped] = useState(false);
  const [showSplash, setShowSplash] = useState(false);
  const [moveMenuOpen, setMoveMenuOpen] = useState(false);

  const frontFaceRef = useRef<HTMLDivElement | null>(null);
  const backFaceRef = useRef<HTMLDivElement | null>(null);
  const detailsBtnRef = useRef<HTMLButtonElement | null>(null);
  const flipBackBtnRef = useRef<HTMLButtonElement | null>(null);
  const didUserToggleRef = useRef(false);

  // Keep hidden face inert so keyboard Tab focus never enters the hidden face
  useEffect(() => {
    const frontEl = frontFaceRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    const backEl = backFaceRef.current as (HTMLDivElement & { inert?: boolean }) | null;
    if (frontEl) frontEl.inert = flipped;
    if (backEl) backEl.inert = !flipped;

    if (didUserToggleRef.current) {
      didUserToggleRef.current = false;
      const targetBtn = flipped ? flipBackBtnRef.current : detailsBtnRef.current;
      targetBtn?.focus({ preventScroll: true });
    }
  }, [flipped]);

  const setFlippedByUser = (next: boolean) => {
    didUserToggleRef.current = true;
    setMoveMenuOpen(false);
    setFlipped(next);
  };

  const handleCardKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && flipped) {
      e.preventDefault();
      e.stopPropagation();
      setFlippedByUser(false);
    }
  };

  const displayName = getDisplayCommonName(
    plant.localizedCommonName || plant.commonName,
    plant.scientificName,
    language,
  );
  const hasDistinctNickname =
    Boolean(plant.commonName?.trim()) &&
    plant.commonName.trim().toLowerCase() !== displayName.trim().toLowerCase() &&
    !plant.commonName.includes('(');

  const wateringDays = rawRow?.frequency_days ?? careProfile?.wateringIntervalDays ?? 7;
  const effectiveDueDate = careTask?.scheduledDate || rawRow?.next_due_date;
  const countdown = useMemo(
    () => getWateringCountdown(effectiveDueDate, todayStr, language),
    [effectiveDueDate, language, todayStr],
  );
  const nextTime12h = careTask?.recommendedTime
    ? formatTime12h(careTask.recommendedTime, language)
    : undefined;
  const lastWateredTime12h = plant.lastWateredAt
    ? formatDateTime12h(plant.lastWateredAt, language)
    : undefined;
  const localizedWeatherHint = careTask ? getLocalizedAdjustmentReason(careTask, language) : '';
  const plainGuide = useMemo(
    () =>
      getPlainLanguageCareGuide({
        commonName: displayName,
        wateringDays,
        sunlight: careProfile?.sunlight,
        soilType: careProfile?.soilType,
        location: plant.confirmedLocation,
        language,
      }),
    [careProfile?.soilType, careProfile?.sunlight, displayName, language, plant.confirmedLocation, wateringDays],
  );

  const plantHistory = useMemo(
    () => healthEntries.filter((e) => e.plantId === plant.id).slice(0, 2),
    [healthEntries, plant.id],
  );

  const stampCode = `9D · ${(plant.id || 'PLT').slice(0, 4).toUpperCase()}`;

  const handleWaterClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (wateringBusy) return;
    setShowSplash(true);
    try {
      await onWaterPlant(plant.id, displayName);
    } finally {
      window.setTimeout(() => setShowSplash(false), 850);
    }
  };

  const handleDragStart = (e: React.DragEvent<HTMLElement>) => {
    if (flipped) {
      e.preventDefault();
      return;
    }
    e.dataTransfer.setData('text/plain', plant.id);
    e.dataTransfer.effectAllowed = 'move';
    onDragStartPlant?.(plant.id);
  };

  const statusPillClass =
    countdown.status === 'overdue'
      ? 'bg-[#FDF2EE] dark:bg-[#3A211A] text-[#B34B2D] dark:text-[#F4A088] border-[#C26A4A]/40'
      : countdown.status === 'due_today'
      ? 'bg-[#F9E8B2] dark:bg-[#2F2813] text-[#4A3806] dark:text-[#F6DC8C] border-[#D9B652]/60'
      : 'bg-white/85 dark:bg-[#141E18] text-[#123524] dark:text-[#C4DEC9] border-[#123524]/15';

  const lightNeed = useMemo(
    () => inferLightNeedFromText(careProfile?.sunlight || ''),
    [careProfile?.sunlight],
  );
  const lightFit = useMemo(
    () => evaluateLocationLightFit(plant.confirmedLocation, lightNeed, displayName),
    [displayName, lightNeed, plant.confirmedLocation],
  );

  const careBadge = useMemo(() => {
    const shortLightLabel = isHi
      ? lightNeed === 'bright_direct'
        ? 'सीधी धूप'
        : lightNeed === 'bright_indirect'
        ? 'तेज़ परोक्ष धूप'
        : lightNeed === 'medium'
        ? 'मध्यम रोशनी'
        : 'कम रोशनी'
      : LIGHT_LEVEL_LABELS[lightNeed];

    if (prominentCareBadge) {
      if (countdown.status === 'overdue') {
        return {
          kind: 'watering' as const,
          label: isHi ? 'पानी देरी से' : 'Water Overdue',
          detail: countdown.badgeLabel,
          tooltip: isHi
            ? `इस पौधे को तुरंत पानी दें (${countdown.badgeLabel})`
            : `Watering overdue (${countdown.badgeLabel})`,
          toneClass:
            'bg-[#FDF2EE]/95 dark:bg-[#3A211A]/95 text-[#9A3412] dark:text-[#FCA5A5] border-[#C26A4A]/55',
          icon: 'water' as const,
        };
      }
      if (countdown.status === 'due_today') {
        return {
          kind: 'watering' as const,
          label: isHi ? 'आज पानी दें' : 'Water Today',
          detail: nextTime12h || (isHi ? 'आज देय' : 'Due today'),
          tooltip: isHi
            ? `आज पानी देने का समय है${nextTime12h ? ` (${nextTime12h})` : ''}`
            : `Scheduled for watering today${nextTime12h ? ` at ${nextTime12h}` : ''}`,
          toneClass:
            'bg-[#FEF8ED]/95 dark:bg-[#2F2813]/95 text-[#7C4D07] dark:text-[#FCD34D] border-[#D9B652]/70',
          icon: 'water' as const,
        };
      }
      if (lightFit.fitStatus === 'mismatch') {
        return {
          kind: 'sunlight' as const,
          label: isHi ? 'धूप बदलें' : 'Sunlight Alert',
          detail: shortLightLabel,
          tooltip: lightFit.hintText,
          toneClass:
            'bg-[#FFF4E5]/95 dark:bg-[#352414]/95 text-[#9A3412] dark:text-[#FDBA74] border-[#D97706]/55',
          icon: 'sun' as const,
        };
      }
      if (countdown.daysUntilDue === 1) {
        return {
          kind: 'watering' as const,
          label: isHi ? 'कल पानी दें' : 'Water Tomorrow',
          detail: nextTime12h || shortLightLabel,
          tooltip: isHi
            ? `कल पानी देना है · ${shortLightLabel}`
            : `Next watering tomorrow · ${shortLightLabel}`,
          toneClass:
            'bg-[#EAF4F8]/95 dark:bg-[#182B33]/95 text-[#1B4D63] dark:text-[#A9D6EC] border-[#3B6B82]/45',
          icon: 'water' as const,
        };
      }
      if (lightFit.fitStatus === 'optimal') {
        return {
          kind: 'sunlight' as const,
          label: isHi ? 'सही धूप' : 'Optimal Sun',
          detail: countdown.badgeLabel,
          tooltip: lightFit.hintText,
          toneClass:
            'bg-[#EDF5EF]/95 dark:bg-[#162920]/95 text-[#123524] dark:text-[#B9DFC4] border-[#1F4E3D]/40',
          icon: 'sun' as const,
        };
      }
      return {
        kind: 'sunlight' as const,
        label: isHi ? 'संतुलित रोशनी' : 'Good Light',
        detail: countdown.badgeLabel,
        tooltip: lightFit.hintText,
        toneClass:
          'bg-[#F7F3E8]/95 dark:bg-[#1E2B24]/95 text-[#1F4E3D] dark:text-[#D5E6D9] border-[#123524]/30',
        icon: 'sun' as const,
      };
    }

    if (countdown.status === 'overdue') {
      return {
        kind: 'watering' as const,
        label: isHi ? 'देखभाल ज़रूरी' : 'Needs Care',
        detail: '',
        tooltip: countdown.badgeLabel,
        toneClass:
          'bg-[#FDF2EE]/95 dark:bg-[#3A211A]/95 text-[#9A3412] dark:text-[#FCA5A5] border-[#C26A4A]/45',
        icon: 'water' as const,
      };
    }
    if (countdown.status === 'due_today') {
      return {
        kind: 'watering' as const,
        label: isHi ? 'आज देखभाल' : 'Care Today',
        detail: '',
        tooltip: countdown.badgeLabel,
        toneClass:
          'bg-[#FEF8ED]/95 dark:bg-[#2F2813]/95 text-[#7C4D07] dark:text-[#FCD34D] border-[#D9B652]/60',
        icon: 'water' as const,
      };
    }
    if (wateringDays >= 10) {
      return {
        kind: 'watering' as const,
        label: isHi ? 'आसान देखभाल' : 'Easy Care',
        detail: '',
        tooltip: isHi ? `हर ${wateringDays} दिन पानी` : `Water every ${wateringDays} days`,
        toneClass:
          'bg-[#EDF5EF]/95 dark:bg-[#162920]/95 text-[#123524] dark:text-[#B9DFC4] border-[#1F4E3D]/30',
        icon: 'sprout' as const,
      };
    }
    if (wateringDays >= 5) {
      return {
        kind: 'watering' as const,
        label: isHi ? 'नियमित देखभाल' : 'Regular Care',
        detail: '',
        tooltip: isHi ? `हर ${wateringDays} दिन पानी` : `Water every ${wateringDays} days`,
        toneClass:
          'bg-[#F7F3E8]/95 dark:bg-[#1E2B24]/95 text-[#1F4E3D] dark:text-[#D5E6D9] border-[#123524]/25',
        icon: 'sprout' as const,
      };
    }
    return {
      kind: 'watering' as const,
      label: isHi ? 'खास देखभाल' : 'Active Care',
      detail: '',
      tooltip: isHi ? `हर ${wateringDays} दिन पानी` : `Water every ${wateringDays} days`,
      toneClass:
        'bg-[#EAF4F8]/95 dark:bg-[#182B33]/95 text-[#1B4D63] dark:text-[#A9D6EC] border-[#3B6B82]/35',
      icon: 'water' as const,
    };
  }, [
    countdown.badgeLabel,
    countdown.daysUntilDue,
    countdown.status,
    isHi,
    lightFit.fitStatus,
    lightFit.hintText,
    lightNeed,
    nextTime12h,
    prominentCareBadge,
    wateringDays,
  ]);

  return (
    <article
      draggable={!flipped}
      onDragStart={handleDragStart}
      onDragEnd={() => onDragEndPlant?.()}
      onKeyDown={handleCardKeyDown}
      data-testid={`plant-stamp-card-${plant.id}`}
      className="group/card stamp-card-interactive stamp-flip-scene relative h-[488px] sm:h-[468px] w-full"
    >
      <div
        data-testid={`plant-stamp-flipper-${plant.id}`}
        data-flipped={flipped ? 'true' : 'false'}
        data-reduced-motion={reduceMotion ? 'true' : 'false'}
        className="stamp-flipper"
      >
        {/* FRONT FACE (Fixed full height, backface-visibility hidden) */}
        <div
          ref={frontFaceRef}
          aria-hidden={flipped}
          className={`stamp-card-perforated stamp-face-preserve stamp-face-front absolute inset-0 h-full w-full ${
            flipped ? 'pointer-events-none select-none' : ''
          }`}
        >
          <div className="h-full rounded-xl bg-[#E4EAD9] dark:bg-[#1C2922] border border-[#CBD5BC] dark:border-[#2C3E34] group-hover/card:border-[#9EB59D] dark:group-hover/card:border-[#415C4D] transition-colors duration-200 overflow-hidden flex flex-col justify-between">
            {/* Postmark Header */}
            <div className="shrink-0 px-3.5 pt-2.5 pb-2 flex items-center justify-between gap-2 border-b border-[#123524]/10 dark:border-[#E4EAD9]/10">
              <div className="flex items-center gap-1.5 text-[10px] font-mono-tabular font-semibold tracking-wider uppercase text-[#123524]/80 dark:text-[#B9CEBE]">
                <GripVertical className="w-3.5 h-3.5 opacity-60 cursor-grab" aria-hidden="true" />
                <span>{stampCode}</span>
                <span aria-hidden="true">·</span>
                <span>PLANTIFY POST</span>
              </div>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold font-mono-tabular shrink-0 ${statusPillClass}`}
              >
                <CalendarClock className="w-3 h-3 shrink-0" />
                <span>{countdown.badgeLabel}</span>
              </span>
            </div>

            {/* Stamp Image Window */}
            <div className="shrink-0 px-3 pt-2.5">
              <div
                className={`relative rounded-xl overflow-hidden border-2 border-white dark:border-[#2B3B32] shadow-sm group-hover/card:shadow-md bg-white dark:bg-[#111714] h-[160px] sm:h-[172px] transition-[transform,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                  showSplash && !reduceMotion ? 'scale-[1.03] -translate-y-1' : ''
                }`}
              >
                <button
                  type="button"
                  tabIndex={flipped ? -1 : 0}
                  onClick={() => onOpenFullProfile(plant.id)}
                  className="block w-full h-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
                >
                  <PlantImage
                    commonName={displayName}
                    scientificName={plant.scientificName}
                    userPhotoUrl={
                      isUserOwnedPhotoRef(plant.photoDataUrl) ? plant.photoDataUrl : undefined
                    }
                    catalogImageUrl={
                      plant.photoDataUrl && !isUserOwnedPhotoRef(plant.photoDataUrl)
                        ? plant.photoDataUrl
                        : undefined
                    }
                    category={plant.plantCategory}
                    alt={displayName}
                    aspectClassName="h-full w-full"
                    className="w-full h-full"
                    imgClassName="w-full h-full object-cover transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-safe:group-hover/card:scale-[1.03]"
                    onResolvedImage={(res) => onCachePlantImage?.(plant.id, res.imageUrl, res)}
                  />
                </button>

                {/* Care Badge Overlay (prominent watering/sunlight status in Collection View) */}
                {prominentCareBadge ? (
                  <div
                    data-testid="plant-care-badge"
                    data-care-kind={careBadge.kind}
                    title={careBadge.tooltip}
                    className={`pointer-events-none absolute inset-x-2 bottom-2 flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold backdrop-blur-sm shadow-sm ${careBadge.toneClass}`}
                  >
                    <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                      {careBadge.icon === 'water' ? (
                        <Droplets className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <Sun className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span className="truncate">{careBadge.label}</span>
                    </span>
                    {careBadge.detail && (
                      <span className="font-mono-tabular text-[11px] font-medium opacity-90 whitespace-nowrap shrink-0">
                        {careBadge.detail}
                      </span>
                    )}
                  </div>
                ) : (
                  <span
                    data-testid="plant-care-badge"
                    data-care-kind={careBadge.kind}
                    title={careBadge.tooltip}
                    className={`pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold backdrop-blur-xs shadow-xs ${careBadge.toneClass}`}
                  >
                    {careBadge.icon === 'water' ? (
                      <Droplets className="w-3 h-3 shrink-0" aria-hidden="true" />
                    ) : (
                      <Sprout className="w-3 h-3 shrink-0" aria-hidden="true" />
                    )}
                    <span>{careBadge.label}</span>
                  </span>
                )}

                {/* Animated Water Droplets Overlay on Water */}
                <AnimatePresence>
                  {showSplash && !reduceMotion && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#123524]/15"
                    >
                      {[0, 1, 2].map((drop) => (
                        <motion.span
                          key={drop}
                          initial={{ y: -26, opacity: 0, scale: 0.7 }}
                          animate={{
                            y: [-22, 12, 24],
                            opacity: [0, 1, 0],
                            scale: [0.8, 1.15, 0.9],
                          }}
                          transition={{
                            duration: 0.65,
                            delay: drop * 0.1,
                            ease: 'easeOut',
                          }}
                          className="mx-1.5 text-[#F9E8B2] drop-shadow"
                        >
                          <Droplets className="w-6 h-6 fill-current text-[#38BDF8]" />
                        </motion.span>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* Common-Name-First Typography & Room / Countdown */}
            <div className="px-3.5 py-2.5 space-y-1.5 flex-1 min-h-0 overflow-hidden">
              <div>
                <button
                  type="button"
                  tabIndex={flipped ? -1 : 0}
                  onClick={() => onOpenFullProfile(plant.id)}
                  className="block text-left w-full group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] rounded"
                >
                  <h3 className="font-display text-lg font-semibold text-[#123524] dark:text-[#F3EFE6] group-hover:underline truncate">
                    {displayName}
                  </h3>
                </button>
                {hasDistinctNickname && (
                  <p className="text-[11px] font-medium text-[#355342] dark:text-[#A9CBB2] truncate">
                    “{plant.commonName}”
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#2B4334] dark:text-[#C5D5CA]">
                <button
                  type="button"
                  tabIndex={flipped ? -1 : 0}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMoveMenuOpen(true);
                  }}
                  title={isHi ? 'कमरा बदलें (या रूम पिल पर ड्रैग करें)' : 'Change room (or drag onto a room filter pill)'}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/75 dark:bg-[#141E18] px-2.5 py-1 text-xs sm:text-[11px] font-medium hover:bg-white dark:hover:bg-[#1E2B24] min-h-[36px] sm:min-h-[32px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
                >
                  <MapPin className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-[#123524] dark:text-[#98C3A4] shrink-0" />
                  <span className="truncate max-w-[140px]">{plant.confirmedLocation}</span>
                </button>

                <span className="font-mono-tabular text-[11px] font-medium text-[#2B4334] dark:text-[#B9C5BD]">
                  {isHi ? `हर ${wateringDays} दिन` : `Every ${wateringDays}d`}
                  {nextTime12h ? ` · ${nextTime12h}` : ''}
                </span>
              </div>

              {localizedWeatherHint && !careTask?.weatherOverrideKept ? (
                <p className="text-[11px] font-medium text-[#123524] dark:text-[#A9CBB2] leading-snug line-clamp-2">
                  {localizedWeatherHint}
                </p>
              ) : (
                <p className="text-xs text-[#2B4334] dark:text-[#B9C5BD] leading-relaxed line-clamp-2">
                  {plainGuide.shortTip}
                </p>
              )}

              {lastWateredTime12h && (
                <p className="text-[10px] font-mono-tabular text-[#355342] dark:text-[#9BB39E] truncate">
                  {isHi ? 'पिछली बार पानी:' : 'Last watered:'} {plant.lastWateredDate || ''} · {lastWateredTime12h}
                </p>
              )}
            </div>

            {/* Tactile One-Handed Action Row: Listen, Water, Details (Flip) */}
            <div className="shrink-0 px-3.5 pb-3 pt-2 border-t border-[#123524]/10 dark:border-[#E4EAD9]/10 grid grid-cols-2 sm:flex sm:flex-wrap sm:items-center sm:justify-between gap-2">
              <ExplainSimplyButton
                compact
                className="w-full sm:w-auto"
                language={language}
                topic={`How to care for ${displayName}`}
                context={`Sunlight: ${careProfile?.sunlight || 'indirect'}, Water every ${wateringDays} days, Room: ${plant.confirmedLocation}`}
                fallbackCareText={`${plainGuide.watering} ${plainGuide.light}`}
              />

              <button
                type="button"
                tabIndex={flipped ? -1 : 0}
                disabled={wateringBusy}
                onClick={handleWaterClick}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#123524] px-3.5 py-2 sm:py-1.5 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] active:scale-[0.97] transition-transform disabled:opacity-60 min-h-[44px] sm:min-h-[38px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] focus-visible:ring-offset-1"
              >
                {wateringBusy ? (
                  <Loader2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 animate-spin shrink-0" />
                ) : (
                  <Droplets className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                )}
                <span>
                  {wateringBusy
                    ? isHi
                      ? 'सहेज रहा...'
                      : 'Watering...'
                    : isHi
                    ? 'पानी दें'
                    : 'Water'}
                </span>
              </button>

              <button
                ref={detailsBtnRef}
                type="button"
                tabIndex={flipped ? -1 : 0}
                aria-expanded={flipped}
                aria-controls={backFaceId}
                data-testid={`stamp-flip-to-back-${plant.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setFlippedByUser(true);
                }}
                className="col-span-2 sm:col-span-1 w-full sm:w-auto inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#123524]/25 dark:border-[#9BB39E]/30 bg-white dark:bg-[#141E18] px-3 py-2 sm:px-2.5 sm:py-1.5 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#F7F3E8] dark:hover:bg-[#1E2B24] active:scale-[0.98] transition-transform min-h-[44px] sm:min-h-[38px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
              >
                <Info className="w-3.5 h-3.5 shrink-0" />
                <span>{isHi ? 'विवरण और देखभाल' : 'Details'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* BACK FACE (Stacked in place at identical fixed height, scrolls internally) */}
        <div
          id={backFaceId}
          ref={backFaceRef}
          aria-hidden={!flipped}
          className={`stamp-card-perforated stamp-face-preserve stamp-face-back absolute inset-0 h-full w-full ${
            !flipped ? 'pointer-events-none select-none' : ''
          }`}
        >
          <div className="h-full rounded-xl bg-[#FAF7EE] dark:bg-[#17211B] border border-[#CBD5BC] dark:border-[#2C3E34] flex flex-col overflow-hidden">
            {/* Fixed Back Header */}
            <div className="shrink-0 px-4 pt-3.5 pb-2.5 flex items-start justify-between gap-2 border-b border-[#E4DDD0] dark:border-[#2A3830]">
              <div className="min-w-0">
                <h3 className="font-display text-base font-semibold text-[#123524] dark:text-[#F3EFE6] truncate">
                  {displayName}
                </h3>
                <p className="text-[11px] text-[#526057] dark:text-[#9BB39E] truncate">
                  {plant.confirmedLocation} · {isHi ? `हर ${wateringDays} दिन पानी` : `Water every ${wateringDays}d`}
                  {nextTime12h ? ` · ${nextTime12h}` : ''}
                </p>
              </div>

              <button
                ref={flipBackBtnRef}
                type="button"
                tabIndex={flipped ? 0 : -1}
                data-testid={`stamp-flip-to-front-${plant.id}`}
                onClick={() => setFlippedByUser(false)}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1 text-[11px] font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#E4EAD9] min-h-[36px] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>{isHi ? 'वापस' : 'Flip back'}</span>
              </button>
            </div>

            {/* Internally Scrollable Back Body (never changes card height) */}
            <div
              data-testid={`stamp-back-scroll-${plant.id}`}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3 space-y-3"
            >
              {/* Plain-language care specifications */}
              <div className="space-y-2 text-xs text-[#1D2923] dark:text-[#F3EFE6]">
                <div className="rounded-xl bg-[#E4EAD9]/65 dark:bg-[#223028] p-2.5 space-y-1">
                  <p className="font-semibold text-[#123524] dark:text-[#CFE1D2] flex items-center gap-1.5">
                    <Droplets className="w-3.5 h-3.5 shrink-0" />
                    <span>{isHi ? 'पानी और मिट्टी' : 'Watering & Soil'}</span>
                  </p>
                  <p className="text-[11px] leading-relaxed text-[#2B4334] dark:text-[#D5E1D8]">
                    {plainGuide.watering} {plainGuide.soil}
                  </p>
                </div>

                <div className="rounded-xl bg-[#F9E8B2]/55 dark:bg-[#2B2514] p-2.5 space-y-1">
                  <p className="font-semibold text-[#4A3806] dark:text-[#F6DC8C] flex items-center gap-1.5">
                    <Sun className="w-3.5 h-3.5 shrink-0" />
                    <span>{isHi ? 'रोशनी और खाद' : 'Light & Feeding'}</span>
                  </p>
                  <p className="text-[11px] leading-relaxed text-[#4A3806] dark:text-[#F0E2B6]">
                    {plainGuide.light}{' '}
                    {isHi
                      ? `हर ${careProfile?.fertilizingIntervalDays || 30} दिन हल्की खाद दें।`
                      : `Feed gently every ${careProfile?.fertilizingIntervalDays || 30} days in active growth.`}
                  </p>
                </div>
              </div>

              {/* Expandable Scientific Name & Origin Drawer */}
              <ScientificDetailsToggle
                compact
                commonName={displayName}
                scientificName={plant.scientificName}
                family={plant.family}
                language={language}
              />

              {/* Recent Health / Care History */}
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-[#526057] dark:text-[#9BB39E] flex items-center gap-1">
                  <History className="w-3.5 h-3.5" />
                  <span>{isHi ? 'हाल का देखभाल इतिहास' : 'Recent care & health log'}</span>
                </p>
                {plantHistory.length === 0 ? (
                  <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] rounded-lg bg-white/80 dark:bg-[#141E18] px-2.5 py-2 border border-[#E4DDD0]/70 dark:border-[#2A3830]">
                    {isHi
                      ? 'कोई समस्या दर्ज नहीं — स्वस्थ और समय पर!'
                      : 'No logged leaf stress — thriving on schedule.'}
                  </p>
                ) : (
                  plantHistory.map((h) => (
                    <div
                      key={h.id}
                      className="rounded-lg bg-white/80 dark:bg-[#141E18] px-2.5 py-1.5 border border-[#E4DDD0]/70 dark:border-[#2A3830] text-[11px]"
                    >
                      <span className="font-semibold">{h.issueType}</span> · {h.description}
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Fixed Back Footer */}
            <div className="shrink-0 px-4 py-2.5 border-t border-[#E4DDD0] dark:border-[#2A3830] flex items-center justify-between gap-2 bg-[#FAF7EE] dark:bg-[#17211B]">
              <button
                type="button"
                tabIndex={flipped ? 0 : -1}
                onClick={() => onOpenFullProfile(plant.id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#123524] px-3.5 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[44px] sm:min-h-[38px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{isHi ? 'पूरा प्रोफ़ाइल खोलें' : 'Open Full Guide'}</span>
              </button>

              <button
                type="button"
                tabIndex={flipped ? 0 : -1}
                onClick={() => setFlippedByUser(false)}
                className="text-xs font-semibold text-[#123524] dark:text-[#9BB39E] hover:underline min-h-[44px] sm:min-h-[38px] px-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] rounded-lg"
              >
                {isHi ? 'स्टैम्प देखें' : 'Front of stamp'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Room Picker Sheet (overlay portal, never alters card height or gets clipped) */}
      <MobileBottomSheet
        open={moveMenuOpen}
        onClose={() => setMoveMenuOpen(false)}
        title={isHi ? 'कमरा बदलें' : 'Move to room'}
        subtitle={displayName}
      >
        <div className="space-y-2">
          {ROOM_FILTER_OPTIONS.filter((r) => r.id !== 'all').map((room) => {
            const targetLoc = roomFilterToDefaultLocation(room.id as RoomFilterId);
            const isCurrent =
              plant.confirmedLocation.toLowerCase().includes(targetLoc.toLowerCase()) ||
              targetLoc.toLowerCase().includes(plant.confirmedLocation.toLowerCase());
            return (
              <button
                key={room.id}
                type="button"
                onClick={() => {
                  onReassignRoom(plant.id, targetLoc);
                  setMoveMenuOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-xl border px-4 py-3 text-sm font-semibold min-h-[48px] transition-colors ${
                  isCurrent
                    ? 'border-[#123524] bg-[#E4EAD9] dark:bg-[#223028] text-[#123524] dark:text-[#D9E5DC]'
                    : 'border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#111714] text-[#1D2923] dark:text-[#F3EFE6]'
                }`}
              >
                <span>{isHi ? room.labelHi : room.labelEn}</span>
                {isCurrent && <Check className="w-4 h-4 shrink-0" />}
              </button>
            );
          })}
        </div>
      </MobileBottomSheet>
    </article>
  );
};
