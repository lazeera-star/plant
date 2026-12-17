import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Check,
  Coins,
  Droplets,
  GripVertical,
  Heart,
  HelpCircle,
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
import { computePlantHappiness, type StampFrameId } from '../lib/gameEngine';
import { getLocalizedAdjustmentReason } from '../lib/smartWateringEngine';
import type { SupabasePlantRow } from '../lib/supabase';
import { formatDateTime12h, formatTime12h } from '../lib/timeFormat';
import type {
  CareTask,
  Plant,
  PlantCareProfile,
  PlantHealthEntry,
  PlantScanRecord,
  SupportedLanguage,
  TaskHistoryEntry,
  WeatherCacheEntry,
} from '../types';
import type { PlantImageCacheMeta } from '../hooks/useSupabasePlantify';
import { ExplainSimplyButton } from './ExplainSimplyButton';
import { MobileBottomSheet } from './MobileBottomSheet';
import { PlantImage } from './PlantImage';
import { isUserOwnedPhotoRef } from '../lib/plantPhotoStorage';
import { play } from '../lib/sound';
import { ScientificDetailsToggle } from './ScientificDetailsToggle';

function formatPostmarkDate(dateStr: string, language: SupportedLanguage): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateStr || '').trim());
  if (!m) return dateStr || '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0));
  try {
    return new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    })
      .format(dt)
      .toUpperCase();
  } catch {
    return dateStr;
  }
}

interface PostageStampPlantCardProps {
  plant: Plant;
  rawRow?: SupabasePlantRow;
  careProfile?: PlantCareProfile;
  careTask?: CareTask;
  careLogs?: TaskHistoryEntry[];
  healthEntries?: PlantHealthEntry[];
  plantScans?: PlantScanRecord[];
  weatherCache?: WeatherCacheEntry | null;
  todayStr: string;
  language: SupportedLanguage;
  stampFrame?: StampFrameId;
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

export const PostageStampPlantCard: React.FC<PostageStampPlantCardProps> = React.memo(({
  plant,
  rawRow,
  careProfile,
  careTask,
  careLogs = [],
  healthEntries = [],
  plantScans = [],
  weatherCache = null,
  todayStr,
  language,
  stampFrame = 'classic_perforated',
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
    play('cardFlip');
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

  const plantDiagnoseScans = useMemo(
    () =>
      plantScans
        .filter((s) => s.plantId === plant.id && s.mode === 'diagnose')
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))),
    [plant.id, plantScans],
  );

  const happiness = useMemo(
    () =>
      computePlantHappiness({
        plant,
        careLogs,
        careTask,
        nextDueDate: rawRow?.next_due_date,
        healthEntries,
        plantScans,
        careProfile,
        weatherCache,
        todayStr,
      }),
    [careLogs, careProfile, careTask, healthEntries, plant, plantScans, rawRow?.next_due_date, todayStr, weatherCache],
  );

  const cosmeticFrameClass =
    stampFrame === 'gold_botanical'
      ? 'stamp-frame-gold'
      : stampFrame === 'pressed_herbarium'
      ? 'stamp-frame-herbarium'
      : '';

  const postmarkDateLabel = useMemo(
    () => formatPostmarkDate(plant.lastWateredDate || todayStr, language),
    [language, plant.lastWateredDate, todayStr],
  );
  const stampCode = `POST · ${postmarkDateLabel}`;

  const handleWaterClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (wateringBusy) return;
    setShowSplash(true);
    try {
      await onWaterPlant(plant.id, displayName);
    } finally {
      window.setTimeout(() => setShowSplash(false), 950);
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
      data-flipped={flipped ? 'true' : 'false'}
      className="group/card stamp-card-interactive stamp-flip-scene relative h-[536px] min-[375px]:h-[516px] sm:h-[468px] w-full"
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
          <div className={`h-full rounded-xl bg-[#E4EAD9] dark:bg-[#1C2922] border border-[#CBD5BC] dark:border-[#2C3E34] group-hover/card:border-[#9EB59D] dark:group-hover/card:border-[#415C4D] transition-colors duration-200 overflow-hidden flex flex-col justify-between ${cosmeticFrameClass}`}>
            {/* Postmark Header with Real Date */}
            <div className="shrink-0 px-3.5 sm:px-3 pt-2.5 sm:pt-2 pb-2 sm:pb-1.5 flex items-center justify-between gap-2 border-b border-dashed border-[#123524]/18 dark:border-[#E4EAD9]/15">
              <div className="flex items-center gap-1.5 min-w-0 text-[10px] font-mono-tabular font-semibold tracking-wider uppercase text-[#123524]/85 dark:text-[#B9CEBE]">
                <GripVertical className="w-3.5 h-3.5 opacity-60 cursor-grab shrink-0" aria-hidden="true" />
                <span
                  data-testid={`stamp-postmark-${plant.id}`}
                  className="inline-flex items-center gap-1 rounded-full border border-dashed border-[#123524]/35 dark:border-[#B9CEBE]/35 px-2 py-0.5 truncate"
                >
                  {stampCode}
                </span>
              </div>
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold font-mono-tabular shrink-0 ${statusPillClass}`}
              >
                <CalendarClock className="w-3 h-3 shrink-0" />
                <span>{countdown.badgeLabel}</span>
              </span>
            </div>

            {/* Stamp Image Window */}
            <div className="shrink-0 px-3.5 sm:px-3 pt-2.5">
              <div
                className={`relative rounded-xl overflow-hidden border-2 border-white dark:border-[#2B3B32] shadow-sm group-hover/card:shadow-md bg-white dark:bg-[#111714] h-[148px] min-[375px]:h-[158px] sm:h-[172px] transition-[transform,box-shadow] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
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

                {/* Animated Water Droplets + Ink Postmark Stamp Overlay on Water */}
                <AnimatePresence>
                  {showSplash && (
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[#123524]/25"
                    >
                      {!reduceMotion && (
                        <div className="flex items-center justify-center">
                          {[0, 1, 2].map((drop) => (
                            <motion.span
                              key={drop}
                              initial={{ y: -24, opacity: 0, scale: 0.7 }}
                              animate={{
                                y: [-20, 10, 22],
                                opacity: [0, 1, 0],
                                scale: [0.8, 1.15, 0.9],
                              }}
                              transition={{
                                duration: 0.65,
                                delay: drop * 0.09,
                                ease: 'easeOut',
                              }}
                              className="mx-1.5 text-[#F9E8B2] drop-shadow"
                            >
                              <Droplets className="w-6 h-6 fill-current text-[#38BDF8]" />
                            </motion.span>
                          ))}
                        </div>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border-2 border-dashed border-[#F7F3E8] bg-[#123524]/90 px-3 py-1 text-[10px] font-mono-tabular font-bold tracking-widest uppercase text-[#F7F3E8] shadow-md ${
                          reduceMotion ? '' : 'animate-postmark-ink'
                        }`}
                      >
                        <Check className="w-3 h-3 text-[#86EFAC]" />
                        <span>{isHi ? `स्टैम्प · ${postmarkDateLabel}` : `STAMPED · ${postmarkDateLabel}`}</span>
                      </span>
                      <motion.span
                        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.9 }}
                        animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: -4, scale: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.45, ease: 'easeOut' }}
                        className="inline-flex items-center gap-1 rounded-full bg-[#F9E8B2] px-2.5 py-0.5 text-[10px] font-mono-tabular font-bold text-[#3D2E06] shadow-sm"
                      >
                        <Coins className="w-3 h-3" aria-hidden="true" />
                        <span>+10 XP · +10</span>
                      </motion.span>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            </div>

            {/* Common-Name-First Typography & Room / Countdown */}
            <div className="px-3.5 py-2.5 space-y-2 sm:space-y-1.5 flex-1 min-h-0 overflow-hidden">
              <div className="min-w-0">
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
                <p className="text-[11px] text-[#355342] dark:text-[#A9CBB2] truncate">
                  {hasDistinctNickname ? `“${plant.commonName}” · ` : ''}
                  {plant.scientificName && plant.scientificName !== 'Species undetermined' ? (
                    <span className="italic">{plant.scientificName}</span>
                  ) : (
                    <span>{plant.confirmedLocation}</span>
                  )}
                </p>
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
                  className="inline-flex items-center gap-1 min-w-0 max-w-full rounded-lg bg-white/75 dark:bg-[#141E18] px-2.5 py-1 text-xs sm:text-[11px] font-medium hover:bg-white dark:hover:bg-[#1E2B24] min-h-[34px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
                >
                  <MapPin className="w-3.5 h-3.5 sm:w-3 sm:h-3 text-[#123524] dark:text-[#98C3A4] shrink-0" />
                  <span className="truncate max-w-[130px] sm:max-w-[140px]">{plant.confirmedLocation}</span>
                </button>

                <span className="font-mono-tabular text-[11px] font-medium text-[#2B4334] dark:text-[#B9C5BD] min-w-0">
                  {isHi ? `हर ${wateringDays} दिन` : `Every ${wateringDays}d`}
                  {nextTime12h ? ` · ${nextTime12h}` : ''}
                </span>
              </div>

              {/* Evidence-Based Plant Health & Condition Meter */}
              <div
                data-testid={`plant-happiness-${plant.id}`}
                data-health-tier={happiness.tier}
                title={isHi ? happiness.messageHi : happiness.messageEn}
                className="pt-0.5 space-y-1.5 sm:space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span
                    className={`inline-flex items-center gap-1 font-semibold truncate ${
                      happiness.tier === 'unassessed'
                        ? 'text-[#526057] dark:text-[#B9C5BD]'
                        : happiness.tier === 'needs_attention'
                        ? 'text-[#B34B2D] dark:text-[#F4A088]'
                        : happiness.tier === 'needs_boost'
                        ? 'text-[#8F530B] dark:text-[#F3C969]'
                        : 'text-[#123524] dark:text-[#CFE1D2]'
                    }`}
                  >
                    {happiness.tier === 'unassessed' ? (
                      <HelpCircle className="w-3 h-3 text-[#6B7A71] dark:text-[#9BB39E] shrink-0" aria-hidden="true" />
                    ) : happiness.tier === 'needs_attention' ? (
                      <AlertTriangle className="w-3 h-3 text-[#C26A4A] dark:text-[#F4A088] shrink-0" aria-hidden="true" />
                    ) : (
                      <Heart
                        className={`w-3 h-3 shrink-0 ${
                          happiness.tier === 'needs_boost'
                            ? 'text-[#D97706] dark:text-[#F3C969]'
                            : 'text-[#2E7D52] dark:text-[#86EFAC]'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                    <span className="truncate">{isHi ? happiness.labelHi : happiness.labelEn}</span>
                  </span>
                  <span className="font-mono-tabular font-semibold text-[#355342] dark:text-[#A9CBB2] shrink-0">
                    {happiness.score === null
                      ? isHi
                        ? 'अज्ञात'
                        : 'Unassessed'
                      : `${happiness.score}%`}
                  </span>
                </div>
                {happiness.score === null ? (
                  <div
                    role="progressbar"
                    aria-label={isHi ? 'पौधे की स्थिति' : 'Plant condition status'}
                    aria-valuetext={isHi ? 'अभी जांच नहीं हुई' : 'Unassessed'}
                    className="h-1.5 w-full rounded-full border border-dashed border-[#8E9B92]/55 dark:border-[#495E51] bg-white/60 dark:bg-[#111714]"
                  />
                ) : (
                  <div
                    role="progressbar"
                    aria-label={isHi ? 'पौधे की स्थिति' : 'Plant condition status'}
                    aria-valuenow={happiness.score}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-1.5 w-full rounded-full bg-white/75 dark:bg-[#111714] overflow-hidden"
                  >
                    <div
                      className={`h-full rounded-full transition-[width] duration-300 ${
                        happiness.tier === 'thriving'
                          ? 'bg-[#1F6E4A] dark:bg-[#7AD09B]'
                          : happiness.tier === 'happy'
                          ? 'bg-[#4C8C62] dark:bg-[#9CC9A8]'
                          : happiness.tier === 'needs_boost'
                          ? 'bg-[#D99B38] dark:bg-[#F3C969]'
                          : 'bg-[#C26A4A] dark:bg-[#F4A088]'
                      }`}
                      style={{ width: `${happiness.score}%` }}
                    />
                  </div>
                )}
                <p className="text-[10px] text-[#355342] dark:text-[#B9C5BD] truncate">
                  {localizedWeatherHint && !careTask?.weatherOverrideKept && happiness.tier !== 'needs_attention'
                    ? localizedWeatherHint
                    : happiness.tier === 'unassessed' ||
                      happiness.tier === 'needs_attention' ||
                      happiness.tier === 'needs_boost'
                    ? isHi
                      ? happiness.messageHi
                      : happiness.messageEn
                    : plainGuide.shortTip}
                </p>
              </div>

              {lastWateredTime12h && (
                <p className="text-[10px] font-mono-tabular text-[#355342] dark:text-[#9BB39E] truncate">
                  {isHi ? 'पिछली बार पानी:' : 'Last watered:'} {plant.lastWateredDate || ''} · {lastWateredTime12h}
                </p>
              )}
            </div>

            {/* Tactile One-Handed Action Row: Water + Details (48px touch targets) */}
            <div className="shrink-0 px-3.5 sm:px-3 pb-3 sm:pb-2.5 pt-2.5 sm:pt-2 border-t border-dashed border-[#123524]/15 dark:border-[#E4EAD9]/15 grid grid-cols-2 gap-2.5 sm:gap-2">
              <button
                type="button"
                data-sound="none"
                tabIndex={flipped ? -1 : 0}
                disabled={wateringBusy}
                onClick={handleWaterClick}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#123524] px-3 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] active:scale-[0.97] transition-transform disabled:opacity-60 min-h-[48px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] focus-visible:ring-offset-1"
              >
                {wateringBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Droplets className="w-4 h-4 shrink-0" />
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
                data-sound="none"
                tabIndex={flipped ? -1 : 0}
                aria-expanded={flipped}
                aria-controls={backFaceId}
                data-testid={`stamp-flip-to-back-${plant.id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  setFlippedByUser(true);
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#123524]/25 dark:border-[#9BB39E]/30 bg-white dark:bg-[#141E18] px-3 py-2 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#F7F3E8] dark:hover:bg-[#1E2B24] active:scale-[0.98] transition-transform min-h-[48px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
              >
                <Info className="w-4 h-4 shrink-0" />
                <span>{isHi ? 'विवरण' : 'Details'}</span>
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
          <div className={`h-full rounded-xl bg-[#FAF7EE] dark:bg-[#17211B] border border-[#CBD5BC] dark:border-[#2C3E34] flex flex-col overflow-hidden ${cosmeticFrameClass}`}>
            {/* Fixed Back Header */}
            <div className="shrink-0 px-3.5 sm:px-4 pt-3.5 pb-2.5 flex items-start justify-between gap-2.5 border-b border-[#E4DDD0] dark:border-[#2A3830]">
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
                data-sound="none"
                tabIndex={flipped ? 0 : -1}
                data-testid={`stamp-flip-to-front-${plant.id}`}
                onClick={() => setFlippedByUser(false)}
                className="inline-flex items-center gap-1 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#E4EAD9] min-h-[48px] shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{isHi ? 'वापस' : 'Flip back'}</span>
              </button>
            </div>

            {/* Internally Scrollable Back Body (never changes card height) */}
            <div
              data-testid={`stamp-back-scroll-${plant.id}`}
              className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 sm:px-4 py-3.5 sm:py-3 space-y-3.5 sm:space-y-3"
            >
              {/* Dynamic Plant Condition Summary */}
              <div className="rounded-xl border border-[#CBD5BC] dark:border-[#2C3E34] bg-white/85 dark:bg-[#141E18] p-3 sm:p-2.5 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-[#123524] dark:text-[#D9E5DC]">
                  <span className="inline-flex items-center gap-1.5">
                    {happiness.tier === 'unassessed' ? (
                      <HelpCircle className="w-3.5 h-3.5 text-[#6B7A71] dark:text-[#9BB39E]" aria-hidden="true" />
                    ) : happiness.tier === 'needs_attention' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-[#C26A4A] dark:text-[#F4A088]" aria-hidden="true" />
                    ) : (
                      <Heart
                        className={`w-3.5 h-3.5 ${
                          happiness.tier === 'needs_boost'
                            ? 'text-[#D97706] dark:text-[#F3C969]'
                            : 'text-[#2E7D52] dark:text-[#86EFAC]'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                    <span>{isHi ? happiness.labelHi : happiness.labelEn}</span>
                  </span>
                  <span className="font-mono-tabular">
                    {happiness.score === null
                      ? isHi
                        ? 'अज्ञात'
                        : 'Unassessed'
                      : `${happiness.score}%`}
                  </span>
                </div>
                <p className="text-[11px] text-[#355342] dark:text-[#B9C5BD] leading-snug">
                  {isHi ? happiness.messageHi : happiness.messageEn}
                </p>
              </div>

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

              <ExplainSimplyButton
                compact
                className="w-full"
                language={language}
                topic={`How to care for ${displayName}`}
                context={`Sunlight: ${careProfile?.sunlight || 'indirect'}, Water every ${wateringDays} days, Room: ${plant.confirmedLocation}`}
                fallbackCareText={`${plainGuide.watering} ${plainGuide.light}`}
              />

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
                {plantHistory.length > 0 ? (
                  plantHistory.map((h) => (
                    <div
                      key={h.id}
                      className="rounded-lg bg-white/80 dark:bg-[#141E18] px-2.5 py-1.5 border border-[#E4DDD0]/70 dark:border-[#2A3830] text-[11px]"
                    >
                      <span className="font-semibold">{h.issueType}</span> · {h.description}
                    </div>
                  ))
                ) : plantDiagnoseScans.length > 0 ? (
                  <div className="rounded-lg bg-white/80 dark:bg-[#141E18] px-2.5 py-2 border border-[#E4DDD0]/70 dark:border-[#2A3830] text-[11px] text-[#1D2923] dark:text-[#E5EBE7]">
                    <span className="font-semibold">
                      {plantDiagnoseScans[0].likelyIssue || (isHi ? 'पत्ती स्वास्थ्य स्कैन' : 'Leaf scan')}:
                    </span>{' '}
                    {plantDiagnoseScans[0].explanation}
                  </div>
                ) : !happiness.assessed ? (
                  <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] rounded-lg bg-white/80 dark:bg-[#141E18] px-2.5 py-2 border border-dashed border-[#CBD5BC] dark:border-[#2A3830]">
                    {isHi
                      ? 'अभी कोई स्वास्थ्य जांच या देखभाल लॉग दर्ज नहीं है — स्थिति जांचने के लिए पत्तियाँ देखें या पानी दर्ज करें।'
                      : 'No health check or care logs recorded yet — inspect leaves or log watering to assess status.'}
                  </p>
                ) : (
                  <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] rounded-lg bg-white/80 dark:bg-[#141E18] px-2.5 py-2 border border-[#E4DDD0]/70 dark:border-[#2A3830]">
                    {isHi
                      ? 'देखभाल लॉग दर्ज हैं — अभी कोई पत्तियों की समस्या दर्ज नहीं है।'
                      : 'Care actions logged — no leaf health issues recorded yet.'}
                  </p>
                )}
              </div>
            </div>

            {/* Fixed Back Footer */}
            <div className="shrink-0 px-3.5 sm:px-4 py-2.5 border-t border-[#E4DDD0] dark:border-[#2A3830] flex items-center justify-between gap-2 bg-[#FAF7EE] dark:bg-[#17211B]">
              <button
                type="button"
                tabIndex={flipped ? 0 : -1}
                onClick={() => onOpenFullProfile(plant.id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#123524] px-3.5 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{isHi ? 'पूरा प्रोफ़ाइल खोलें' : 'Open Full Guide'}</span>
              </button>

              <button
                type="button"
                data-sound="none"
                tabIndex={flipped ? 0 : -1}
                onClick={() => setFlippedByUser(false)}
                className="text-xs font-semibold text-[#123524] dark:text-[#9BB39E] hover:underline min-h-[48px] px-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] rounded-lg"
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
});
PostageStampPlantCard.displayName = 'PostageStampPlantCard';
