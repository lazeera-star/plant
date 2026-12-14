import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Check, Droplets, Loader2, Plus, RefreshCw, Search, Sparkles, X } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { sanitizeClientErrorMessage } from '../lib/apiClient';
import {
  getRoomFilterCounts,
  matchesRoomFilters,
  ROOM_FILTER_OPTIONS,
  toggleRoomFilterSelection,
  type RoomFilterId,
} from '../lib/careGamification';
import {
  matchesSoilOrMoistureFilter,
  SOIL_MOISTURE_FILTER_OPTIONS,
  type SoilMoistureFilterValue,
} from '../lib/plantCollectionFilters';
import { formatTaskTypeLabel, getLocalTodayYYYYMMDD, type SupabasePlantRow } from '../lib/supabase';
import { play } from '../lib/sound';
import { fetchAiPlantCareGuideApi } from '../services/plantApiService';
import type { LocalPlantExtras, PlantImageCacheMeta } from '../hooks/useSupabasePlantify';
import { AiCareGuideCard } from './AiCareGuideCard';
import type { CatalogBatchSelection } from './PlantCatalogBrowser';
import { PostageStampPlantCard } from './PostageStampPlantCard';

const PlantCatalogBrowser = lazy(() =>
  import('./PlantCatalogBrowser').then((m) => ({ default: m.PlantCatalogBrowser })),
);
import type { StampFrameId } from '../lib/gameEngine';
import type {
  CareTask,
  Plant,
  PlantCareGuide,
  PlantCareProfile,
  PlantCatalogItem,
  PlantHealthEntry,
  SupportedLanguage,
  TaskHistoryEntry,
} from '../types';

interface PlantsCollectionViewProps {
  language?: SupportedLanguage;
  plants: Plant[];
  plantRows: SupabasePlantRow[];
  careProfiles: Record<string, PlantCareProfile>;
  tasks?: CareTask[];
  careLogs?: TaskHistoryEntry[];
  healthHistory?: PlantHealthEntry[];
  todayStr?: string;
  stampFrame?: StampFrameId;
  catalogOpen: boolean;
  onOpenCatalog: () => void;
  onCloseCatalog: () => void;
  catalogItems: PlantCatalogItem[];
  liveSearchBusy: boolean;
  liveSearchError: { code: string; status: number; message: string } | null;
  onClearSearchError: () => void;
  onSearchCatalog: (
    query: string,
    languageOverride?: SupportedLanguage,
  ) => Promise<{ item: PlantCatalogItem; cached: boolean; provider?: string }>;
  onAutoFillCareGuide?: (params: {
    commonName: string;
    scientificName?: string;
    category?: string;
    environmentNote?: string;
    language?: SupportedLanguage;
    forceRefresh?: boolean;
  }) => Promise<PlantCareGuide>;
  onAddMultiplePlants: (selections: CatalogBatchSelection[]) => Promise<string[]>;
  onSelectPlant: (plantId: string) => void;
  onNavigateIdentify: () => void;
  onAddRealPlant: (params: {
    name: string;
    task_type: string;
    frequency_days: number;
    next_due_date: string;
    extras?: LocalPlantExtras;
  }) => Promise<unknown>;
  onMarkPlantDone: (plantId: string, displayName?: string) => Promise<void>;
  onReassignRoom?: (plantId: string, nextRoomLabel: string) => void;
  onCachePlantImage?: (plantId: string, imageUrl: string, meta?: PlantImageCacheMeta) => void;
}

const TASK_TYPE_OPTIONS = [
  'watering',
  'fertilizing',
  'pruning',
  'soil_inspection',
  'pest_inspection',
  'leaf_cleaning',
];

export const PlantsCollectionView: React.FC<PlantsCollectionViewProps> = ({
  language = 'en',
  plants,
  plantRows,
  careProfiles,
  tasks = [],
  careLogs = [],
  healthHistory = [],
  todayStr,
  stampFrame = 'classic_perforated',
  catalogOpen,
  onOpenCatalog,
  onCloseCatalog,
  catalogItems,
  liveSearchBusy,
  liveSearchError,
  onClearSearchError,
  onSearchCatalog,
  onAutoFillCareGuide,
  onAddMultiplePlants,
  onSelectPlant,
  onNavigateIdentify,
  onAddRealPlant,
  onMarkPlantDone,
  onReassignRoom,
  onCachePlantImage,
}) => {
  const { t } = useTranslation();
  const isHi = language === 'hi';
  const reduceMotion = useReducedMotion();
  const today = todayStr || getLocalTodayYYYYMMDD();

  const [search, setSearch] = useState('');
  const [selectedRooms, setSelectedRooms] = useState<RoomFilterId[]>([]);
  const [soilMoistureFilter, setSoilMoistureFilter] = useState<SoilMoistureFilterValue>('all');
  const [showManualModal, setShowManualModal] = useState(false);

  const [name, setName] = useState('');
  const [taskType, setTaskType] = useState('watering');
  const [frequencyDays, setFrequencyDays] = useState(7);
  const [nextDueDate, setNextDueDate] = useState(() => getLocalTodayYYYYMMDD());
  const [location, setLocation] = useState('Living Room Window');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [markingId, setMarkingId] = useState<string | null>(null);

  // AI Auto-Fill state inside Add Plant modal (zero manual typing)
  const [autoGuide, setAutoGuide] = useState<PlantCareGuide | null>(null);
  const [autoGuideBusy, setAutoGuideBusy] = useState(false);
  const [autoGuideError, setAutoGuideError] = useState<string | null>(null);
  const lastFetchedQueryRef = useRef<string>('');
  const autoGuideRunRef = useRef(0);

  const runAutoFillForName = useCallback(
    async (rawName: string, forceRefresh = false) => {
      const trimmed = rawName.trim();
      if (trimmed.length < 2) return;
      const runId = ++autoGuideRunRef.current;
      lastFetchedQueryRef.current = `${language}:${trimmed.toLowerCase()}`;
      setAutoGuideBusy(true);
      setAutoGuideError(null);
      let timeoutId: number | undefined;
      try {
        const resolver = onAutoFillCareGuide
          ? (p: {
              commonName: string;
              environmentNote?: string;
              language: SupportedLanguage;
              forceRefresh?: boolean;
            }) => onAutoFillCareGuide(p)
          : fetchAiPlantCareGuideApi;

        const guide = await Promise.race([
          resolver({
            commonName: trimmed,
            environmentNote: location,
            language,
            forceRefresh,
          }),
          new Promise<never>((_, reject) => {
            timeoutId = window.setTimeout(
              () => reject(new Error('Care guide took too long to load. Please try again.')),
              8000,
            );
          }),
        ]);
        if (autoGuideRunRef.current !== runId) return;
        setAutoGuide(guide);
        if (guide.watering?.frequencyDays > 0) {
          setFrequencyDays(guide.watering.frequencyDays);
        }
        if (guide.indoorOutdoor === 'outdoor' && location === 'Living Room Window') {
          setLocation('Balcony');
        }
      } catch (err) {
        if (autoGuideRunRef.current !== runId) return;
        play('error');
        setAutoGuideError(
          sanitizeClientErrorMessage(
            err instanceof Error ? err.message : 'Unable to auto-fill care rules right now.',
          ),
        );
      } finally {
        if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        if (autoGuideRunRef.current === runId) {
          setAutoGuideBusy(false);
        }
      }
    },
    [language, location, onAutoFillCareGuide],
  );

  // Automatic debounced AI care guide lookup when typing a plant name (>= 3 chars)
  useEffect(() => {
    if (!showManualModal) return;
    const trimmed = name.trim();
    if (trimmed.length < 3) {
      if (trimmed.length === 0) {
        setAutoGuide(null);
        setAutoGuideError(null);
        lastFetchedQueryRef.current = '';
      }
      return;
    }
    const scoped = `${language}:${trimmed.toLowerCase()}`;
    if (lastFetchedQueryRef.current === scoped) return;

    const timer = window.setTimeout(() => {
      void runAutoFillForName(trimmed, false);
    }, 500);
    return () => window.clearTimeout(timer);
  }, [language, name, runAutoFillForName, showManualModal]);

  const plantsMatchingSearchAndSoil = useMemo(
    () =>
      plants.filter((p) => {
        const rawRow = plantRows.find((r) => r.id === p.id);
        if (!matchesSoilOrMoistureFilter(p, careProfiles[p.id], rawRow, soilMoistureFilter)) {
          return false;
        }
        const q = search.trim().toLowerCase();
        return (
          !q ||
          (p.commonName || '').toLowerCase().includes(q) ||
          (p.scientificName || '').toLowerCase().includes(q) ||
          (p.confirmedLocation || '').toLowerCase().includes(q)
        );
      }),
    [careProfiles, plantRows, plants, search, soilMoistureFilter],
  );

  const roomCounts = useMemo(
    () => getRoomFilterCounts(plantsMatchingSearchAndSoil),
    [plantsMatchingSearchAndSoil],
  );

  const filtered = useMemo(
    () =>
      plantsMatchingSearchAndSoil.filter((p) =>
        matchesRoomFilters(p.confirmedLocation, selectedRooms),
      ),
    [plantsMatchingSearchAndSoil, selectedRooms],
  );

  const hasActiveFilters =
    Boolean(search.trim()) || selectedRooms.length > 0 || soilMoistureFilter !== 'all';

  const moistureOptions = useMemo(
    () => SOIL_MOISTURE_FILTER_OPTIONS.filter((opt) => opt.group === 'moisture'),
    [],
  );
  const soilOptions = useMemo(
    () => SOIL_MOISTURE_FILTER_OPTIONS.filter((opt) => opt.group === 'soil'),
    [],
  );

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setFormError(null);
    try {
      const cg = autoGuide;
      await onAddRealPlant({
        name: name.trim(),
        task_type: taskType,
        frequency_days: Math.max(1, Number(frequencyDays) || cg?.watering?.frequencyDays || 7),
        next_due_date: nextDueDate || getLocalTodayYYYYMMDD(),
        extras: {
          confirmedLocation: location.trim() || 'Living Room Window',
          scientificName:
            cg?.scientificName && cg.scientificName !== 'Species to confirm'
              ? cg.scientificName
              : undefined,
          localizedCommonName: cg?.localizedCommonName || cg?.commonName,
          family: cg?.family || undefined,
          origin: cg?.origin || undefined,
          plantCategory: cg?.plantCategory,
          indoorOutdoor: cg?.indoorOutdoor || 'indoor',
          wateringAmount: cg?.watering?.amount,
          wateringSummary: cg?.watering?.summary,
          wateringWeatherHints: cg?.watering?.weatherAdjustmentHints,
          sunlight: cg?.sunlight?.summary,
          sunlightPlacementAdvice: cg?.sunlight?.placementAdvice,
          soilType: cg?.soilMix,
          fertilizingIntervalDays: cg?.fertilization?.frequencyDays,
          fertilizerType: cg?.fertilization?.fertilizerType,
          fertilizerScheduleNote: cg?.fertilization?.scheduleNote,
          fertilizerPauseNote: cg?.fertilization?.whenToPause,
          pruningIntervalDays: cg?.pruning?.intervalDays,
          pruningGuidance: cg?.pruning?.guidance,
          humidity: cg?.humidity,
          temperatureRange: cg?.temperatureRange,
          pestInspectionDays: cg?.pestInspectionDays,
          botanicalTheoryNote: cg?.botanicalTheoryNote,
          beginnerTips: cg?.beginnerTips,
          careGuideSourceBadge: cg?.sourceBadge,
          toxicityWarnings: cg?.toxicityWarnings,
        },
      });
      setShowManualModal(false);
      setName('');
      setTaskType('watering');
      setFrequencyDays(7);
      setLocation('Living Room Window');
      setAutoGuide(null);
      setAutoGuideError(null);
      lastFetchedQueryRef.current = '';
      setNextDueDate(getLocalTodayYYYYMMDD());
    } catch (err) {
      play('error');
      setFormError(err instanceof Error ? err.message : 'Unable to save plant right now.');
    } finally {
      setSaving(false);
    }
  };

  if (catalogOpen) {
    return (
      <Suspense
        fallback={
          <div className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-10 flex items-center justify-center gap-2.5 text-sm text-[#526057] dark:text-[#B9C5BD]">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>{isHi ? 'कैटलॉग लोड हो रहा है...' : 'Loading plant catalog...'}</span>
          </div>
        }
      >
        <PlantCatalogBrowser
          language={language}
          catalogItems={catalogItems}
          liveSearchBusy={liveSearchBusy}
          liveSearchError={liveSearchError}
          onClearSearchError={onClearSearchError}
          onSearchCatalog={onSearchCatalog}
          onAutoFillCareGuide={onAutoFillCareGuide}
          onAddMultiplePlants={onAddMultiplePlants}
          onDone={(createdIds) => {
            onCloseCatalog();
            if (createdIds && createdIds.length === 1) {
              onSelectPlant(createdIds[0]);
            }
          }}
          onBack={onCloseCatalog}
        />
      </Suspense>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
          {t('plants.title')}
        </h1>

        <div className="flex flex-wrap items-center gap-2.5">
          <motion.button
            type="button"
            whileTap={reduceMotion ? undefined : { scale: 0.95 }}
            onClick={() => {
              setFormError(null);
              setAutoGuide(null);
              setAutoGuideError(null);
              lastFetchedQueryRef.current = '';
              setNextDueDate(getLocalTodayYYYYMMDD());
              setShowManualModal(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-4 py-2.5 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[48px]"
          >
            <Plus className="w-4 h-4" />
            <span>{isHi ? 'पौधा जोड़ें' : 'Add Plant'}</span>
          </motion.button>

          <button
            type="button"
            onClick={onOpenCatalog}
            className="inline-flex items-center gap-2 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-4 py-2.5 text-xs font-semibold min-h-[48px]"
          >
            <BookOpen className="w-4 h-4" />
            <span>{isHi ? `कैटलॉग (${catalogItems.length})` : `Add from Catalog (${catalogItems.length})`}</span>
          </button>

          <button
            type="button"
            onClick={onNavigateIdentify}
            className="inline-flex items-center gap-2 rounded-xl bg-[#E4EAD9] dark:bg-[#223028] px-4 py-2.5 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] min-h-[48px]"
          >
            <span>{t('dashboard.identifyCta')}</span>
          </button>
        </div>
      </div>

      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#6B7A71] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isHi ? 'नाम या कमरे से अपने पौधे खोजें...' : 'Filter your plants by name or room...'}
              className="w-full rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] pl-10 pr-3.5 py-2.5 text-base sm:text-sm min-h-[48px]"
            />
          </div>

          <div className="relative sm:w-60 shrink-0">
            <Droplets
              aria-hidden="true"
              className="w-4 h-4 text-[#1F4E3D] dark:text-[#9BB39E] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            />
            <select
              aria-label={isHi ? 'मिट्टी या नमी के अनुसार फ़िल्टर करें' : 'Filter by soil type or moisture'}
              data-testid="soil-moisture-filter-select"
              value={soilMoistureFilter}
              onChange={(e) => setSoilMoistureFilter(e.target.value as SoilMoistureFilterValue)}
              className={`w-full rounded-xl border bg-white dark:bg-[#1A231E] pl-9 pr-8 py-2.5 text-base sm:text-sm font-medium min-h-[48px] transition-colors ${
                soilMoistureFilter !== 'all'
                  ? 'border-[#123524] dark:border-[#9BB39E] text-[#123524] dark:text-[#F3EFE6]'
                  : 'border-[#DED7C6] dark:border-[#2A3830] text-[#2B4334] dark:text-[#C5D5CA]'
              }`}
            >
              <option value="all">
                {isHi ? 'सभी मिट्टी व नमी' : 'All soil & moisture'}
              </option>
              <optgroup label={isHi ? 'नमी की आवश्यकता' : 'Moisture Requirement'}>
                {moistureOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {isHi ? opt.labelHi : opt.labelEn}
                  </option>
                ))}
              </optgroup>
              <optgroup label={isHi ? 'मिट्टी का प्रकार' : 'Soil Type'}>
                {soilOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {isHi ? opt.labelHi : opt.labelEn}
                  </option>
                ))}
              </optgroup>
            </select>
          </div>
        </div>

        <div
          role="group"
          aria-label={isHi ? 'कमरे के अनुसार फ़िल्टर करें' : 'Filter by room'}
          className="flex flex-nowrap sm:flex-wrap items-center gap-1.5 overflow-x-auto no-scrollbar pb-1 -mx-1 px-1"
        >
          {ROOM_FILTER_OPTIONS.filter((room) => {
            if (room.id === 'all') return true;
            return (roomCounts[room.id] ?? 0) > 0 || selectedRooms.includes(room.id);
          }).map((room) => {
            const isAllChip = room.id === 'all';
            const active = isAllChip
              ? selectedRooms.length === 0
              : selectedRooms.includes(room.id);
            const count = roomCounts[room.id] ?? 0;

            return (
              <button
                key={room.id}
                type="button"
                aria-pressed={active}
                data-testid={`room-filter-chip-${room.id}`}
                onClick={() => setSelectedRooms((prev) => toggleRoomFilterSelection(prev, room.id))}
                className={`inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors min-h-[48px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] dark:focus-visible:ring-[#9BB39E] ${
                  active
                    ? 'border-[#123524] bg-[#123524] text-[#F7F3E8] dark:border-[#9BB39E] dark:bg-[#234B36] dark:text-[#F7F3E8]'
                    : 'border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] text-[#2B4334] dark:text-[#C5D5CA] hover:border-[#123524]/40 dark:hover:border-[#9BB39E]/50'
                }`}
              >
                {!isAllChip && active && (
                  <Check aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{isHi ? room.labelHi : room.labelEn}</span>
                <span
                  data-testid={`room-filter-count-${room.id}`}
                  className={`font-mono-tabular inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-md text-[11px] font-semibold transition-colors ${
                    active
                      ? 'bg-[#F7F3E8]/20 text-[#F7F3E8]'
                      : 'bg-[#EEF1E8] dark:bg-[#24332A] text-[#1F4E3D] dark:text-[#C5D5CA]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}

          {selectedRooms.length > 1 && (
            <button
              type="button"
              data-testid="room-filter-clear"
              onClick={() => setSelectedRooms([])}
              className="inline-flex items-center gap-1 shrink-0 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold text-[#526057] dark:text-[#9BB39E] hover:text-[#123524] dark:hover:text-[#F3EFE6] min-h-[48px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
            >
              <X aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isHi
                  ? `साफ़ करें (${selectedRooms.length})`
                  : `Clear (${selectedRooms.length})`}
              </span>
            </button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-10 text-center space-y-4">
          <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">
            {plants.length > 0 && hasActiveFilters
              ? isHi
                ? 'चुने गए कमरे, खोज या मिट्टी फ़िल्टर से कोई पौधा मेल नहीं खाता।'
                : 'No plants match your current room, search, or soil/moisture filters.'
              : t('dashboard.emptyPlants')}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            {plants.length > 0 && hasActiveFilters ? (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setSelectedRooms([]);
                  setSoilMoistureFilter('all');
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-5 py-2.5 text-xs font-semibold text-[#F7F3E8] min-h-[44px]"
              >
                <span>{isHi ? 'फ़िल्टर रीसेट करें' : 'Reset Filters'}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setShowManualModal(true)}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-5 py-2.5 text-xs font-semibold text-[#F7F3E8] min-h-[44px]"
                >
                  <Plus className="w-4 h-4" />
                  <span>{isHi ? 'पहला पौधा जोड़ें' : 'Add Your First Plant'}</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenCatalog}
                  className="inline-flex items-center gap-2 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] px-5 py-2.5 text-xs font-semibold min-h-[44px]"
                >
                  <BookOpen className="w-4 h-4" />
                  <span>{isHi ? `${catalogItems.length} प्रजातियाँ देखें` : `Browse ${catalogItems.length} Species`}</span>
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {filtered.map((plant) => (
            <PostageStampPlantCard
              key={plant.id}
              plant={plant}
              rawRow={plantRows.find((r) => r.id === plant.id)}
              careProfile={careProfiles[plant.id]}
              careTask={tasks.find((tk) => tk.plantId === plant.id && tk.taskType === 'watering') || tasks.find((tk) => tk.plantId === plant.id)}
              careLogs={careLogs}
              healthEntries={healthHistory}
              todayStr={today}
              language={language}
              stampFrame={stampFrame}
              prominentCareBadge
              wateringBusy={markingId === plant.id}
              onWaterPlant={async (pid, dispName) => {
                setMarkingId(pid);
                try {
                  await onMarkPlantDone(pid, dispName);
                } finally {
                  setMarkingId(null);
                }
              }}
              onOpenFullProfile={onSelectPlant}
              onReassignRoom={(pid, nextLoc) => onReassignRoom?.(pid, nextLoc)}
              onCachePlantImage={onCachePlantImage}
            />
          ))}
        </div>
      )}

      {showManualModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4 backdrop-blur-sm"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowManualModal(false);
          }}
        >
          <form
            onSubmit={(e) => void handleManualSubmit(e)}
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-6 pb-safe max-h-[92dvh] overflow-y-auto space-y-4"
          >
            <div className="sm:hidden flex justify-center -mt-1 mb-1">
              <span className="h-1 w-10 rounded-full bg-[#CBD5BC] dark:bg-[#2C3E34]" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <h3 className="font-display text-xl font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi ? 'नया पौधा जोड़ें' : 'Add Plant'}
              </h3>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                {isHi
                  ? 'सिर्फ पौधे का नाम लिखें — पानी, धूप, मिट्टी और खाद के नियम AI खुद भर देगा।'
                  : 'Just type the plant name — AI automatically fills watering, sun, soil, and fertilizing rules.'}
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">
                  {isHi ? 'पौधे का नाम' : 'Plant Name'}
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={isHi ? 'जैसे तुलसी, एरेका पाम, गुलाब...' : 'e.g., Areca Palm, Tulsi, Money Plant'}
                    className="flex-1 min-w-0 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3 py-2 text-sm min-h-[44px]"
                  />
                  <button
                    type="button"
                    disabled={autoGuideBusy || name.trim().length < 2}
                    onClick={() => void runAutoFillForName(name, Boolean(autoGuide))}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#123524]/30 dark:border-[#9BB39E]/30 bg-[#E4EAD9] dark:bg-[#223028] px-3.5 py-2 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] min-h-[44px] disabled:opacity-50 shrink-0"
                  >
                    {autoGuideBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : autoGuide ? (
                      <RefreshCw className="w-3.5 h-3.5" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {autoGuideBusy
                        ? isHi
                          ? 'तैयार हो रहा है...'
                          : 'Auto-filling...'
                        : autoGuide
                        ? isHi
                          ? 'रीफ्रेश करें'
                          : 'Refresh AI Care'
                        : isHi
                        ? 'AI से भरें'
                        : 'Auto-Fill Care'}
                    </span>
                  </button>
                </div>
              </div>

              {(autoGuideBusy || autoGuide || autoGuideError) && (
                <AiCareGuideCard
                  compact
                  guide={autoGuide}
                  loading={autoGuideBusy}
                  error={autoGuideError}
                  language={language}
                  onRefresh={() => void runAutoFillForName(name, true)}
                />
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">
                    {isHi ? 'देखभाल प्रकार' : 'Task Type'}
                  </label>
                  <select
                    value={taskType}
                    onChange={(e) => setTaskType(e.target.value)}
                    className="w-full rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3 py-2 text-sm min-h-[44px]"
                  >
                    {TASK_TYPE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {formatTaskTypeLabel(opt)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">
                    {isHi ? 'अंतराल (दिन)' : 'Watering (days)'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={180}
                    required
                    value={frequencyDays}
                    onChange={(e) => setFrequencyDays(Number(e.target.value))}
                    className="w-full font-mono-tabular rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3 py-2 text-sm min-h-[44px]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">
                    {isHi ? 'अगली तिथि' : 'Next Due Date'}
                  </label>
                  <input
                    type="date"
                    required
                    value={nextDueDate}
                    onChange={(e) => setNextDueDate(e.target.value)}
                    className="w-full font-mono-tabular rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3 py-2 text-sm min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#526057] dark:text-[#B9C5BD] mb-1">
                    {isHi ? 'कमरा' : 'Room'}
                  </label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    className="w-full rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#F7F3E8] dark:bg-[#111714] px-3 py-2 text-sm min-h-[44px]"
                  />
                </div>
              </div>
            </div>

            {formError && (
              <p className="text-xs font-medium text-[#C26A4A]">
                {sanitizeClientErrorMessage(formError, 'Could not save this plant right now. Please try again.')}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowManualModal(false)}
                className="rounded-xl border border-[#DED7C6] dark:border-[#2A3830] px-4 py-2 text-xs font-medium min-h-[44px]"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-[#123524] px-4 py-2 text-xs font-semibold text-[#F7F3E8] min-h-[44px]"
              >
                {saving ? t('common.loading') : t('common.save')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
