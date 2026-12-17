import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Calendar,
  CheckCircle2,
  ExternalLink,
  Heart,
  HeartPulse,
  HelpCircle,
  ImagePlus,
  Leaf,
  RefreshCw,
  Save,
  Sliders,
  Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { FRIENDLY_AI_BUSY_TEXT, sanitizeClientErrorMessage } from '../lib/apiClient';
import {
  getDisplayCommonName,
  getPlainLanguageCareGuide,
} from '../lib/botanicalPlainLanguage';
import { computePlantHappiness } from '../lib/gameEngine';
import { compressImageFile } from '../lib/imageUtils';
import {
  HOME_LOCATION_PRESETS,
  evaluateLocationLightFit,
  inferLightNeedFromText,
} from '../lib/homeLocations';
import { formatLocalDate } from '../lib/scheduler';
import { getLocalizedAdjustmentReason } from '../lib/smartWateringEngine';
import { formatDateTime12h, formatTime12h } from '../lib/timeFormat';
import { fetchAiPlantCareGuideApi } from '../services/plantApiService';
import { AiCareGuideCard } from './AiCareGuideCard';
import { ExplainSimplyButton } from './ExplainSimplyButton';
import { PlantHistoryFrequencyChart } from './PlantHistoryFrequencyChart';
import { PlantImage } from './PlantImage';
import { isUserOwnedPhotoRef } from '../lib/plantPhotoStorage';
import { ScientificDetailsToggle } from './ScientificDetailsToggle';
import type { PlantImageCacheMeta } from '../hooks/useSupabasePlantify';
import type { ClientResolvedPlantImage } from '../lib/plantImageResolver';
import type {
  CareTask,
  HealthIssueType,
  Plant,
  PlantCareGuide,
  PlantCareProfile,
  PlantHealthEntry,
  PlantScanRecord,
  SupportedLanguage,
  TaskHistoryEntry,
  WeatherCacheEntry,
} from '../types';

interface PlantProfileViewProps {
  plant: Plant;
  profile: PlantCareProfile;
  tasks: CareTask[];
  healthEntries: PlantHealthEntry[];
  careLogs?: TaskHistoryEntry[];
  plantScans?: PlantScanRecord[];
  weatherCache?: WeatherCacheEntry | null;
  todayStr?: string;
  language: SupportedLanguage;
  onBack: () => void;
  onUpdateProfile: (
    plantId: string,
    plantPatch: Partial<Plant>,
    profilePatch: Partial<PlantCareProfile>,
    reasonNote?: string,
  ) => Promise<void>;
  onRefreshResearch: (plantId: string, language: SupportedLanguage) => Promise<unknown>;
  onDeletePlant: (plantId: string) => Promise<void>;
  onAddHealthEntry: (params: {
    plantId: string;
    eventDate: string;
    issueType: HealthIssueType;
    severity: 'low' | 'moderate' | 'high';
    description: string;
    photoDataUrl?: string;
  }) => Promise<void>;
  onToggleHealthResolved: (entryId: string, resolved: boolean) => Promise<void>;
  onDeleteHealthEntry: (entryId: string) => Promise<void>;
  onCompleteTask: (task: CareTask) => Promise<void>;
  onCachePlantImage?: (plantId: string, imageUrl: string, meta?: PlantImageCacheMeta) => void;
  onAutoFillCareGuide?: (params: {
    commonName: string;
    scientificName?: string;
    category?: string;
    environmentNote?: string;
    language?: SupportedLanguage;
    forceRefresh?: boolean;
    plantId?: string;
    applyFrequencyToPlant?: boolean;
  }) => Promise<PlantCareGuide>;
}

type ProfileTab = 'overview' | 'care' | 'environment' | 'schedule' | 'health' | 'sources';

export const PlantProfileView: React.FC<PlantProfileViewProps> = ({
  plant,
  profile,
  tasks,
  healthEntries,
  careLogs = [],
  plantScans = [],
  weatherCache = null,
  todayStr,
  language,
  onBack,
  onUpdateProfile,
  onRefreshResearch,
  onDeletePlant,
  onAddHealthEntry,
  onToggleHealthResolved,
  onDeleteHealthEntry,
  onCompleteTask,
  onCachePlantImage,
  onAutoFillCareGuide,
}) => {
  const { t } = useTranslation();
  const isHi = language === 'hi';
  const displayCommonName = getDisplayCommonName(
    plant.localizedCommonName || plant.commonName,
    plant.scientificName,
    language,
  );
  const [activeTab, setActiveTab] = useState<ProfileTab>('overview');
  const [researching, setResearching] = useState(false);
  const [researchError, setResearchError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  // Editable Care & Environment state
  const [wateringDays, setWateringDays] = useState(profile.wateringIntervalDays);
  const [wateringAmount, setWateringAmount] = useState(profile.wateringAmount || '');
  const [preferredWateringTime, setPreferredWateringTime] = useState(profile.preferredWateringTime || '07:30');
  const [soilMoisturePreference, setSoilMoisturePreference] = useState(profile.soilMoisturePreference || '');
  const [seasonalAdjustment, setSeasonalAdjustment] = useState(profile.seasonalAdjustment || '');
  const [sunlight, setSunlight] = useState(profile.sunlight);
  const [fertilizingDays, setFertilizingDays] = useState(profile.fertilizingIntervalDays);
  const [fertilizerType, setFertilizerType] = useState(profile.fertilizerType || '');
  const [pruningDays, setPruningDays] = useState(profile.pruningIntervalDays);
  const [repottingMonths, setRepottingMonths] = useState(profile.repottingMonths || 12);
  const [pestInspectionDays, setPestInspectionDays] = useState(profile.pestInspectionDays);

  const [confirmedLocation, setConfirmedLocation] = useState(plant.confirmedLocation);
  const [indoorOutdoor, setIndoorOutdoor] = useState(plant.indoorOutdoor);
  const [growthStage, setGrowthStage] = useState(plant.growthStage);
  const [potSize, setPotSize] = useState(profile.potSize || 'Medium (20 cm)');
  const [soilType, setSoilType] = useState(profile.soilType || 'Well-draining mix');
  const [drainage, setDrainage] = useState(profile.drainage || 'Drainage holes with saucer');
  const [humidity, setHumidity] = useState(profile.humidity || '45%–60%');
  const [temperatureRange, setTemperatureRange] = useState(profile.temperatureRange || '18°C–28°C');
  const [notes, setNotes] = useState(plant.notes || '');

  // Health History logger state
  const healthPhotoRef = useRef<HTMLInputElement | null>(null);
  const [eventDate, setEventDate] = useState(() => formatLocalDate(new Date()));
  const [issueType, setIssueType] = useState<HealthIssueType>('pest_infestation');
  const [severity, setSeverity] = useState<'low' | 'moderate' | 'high'>('moderate');
  const [healthDesc, setHealthDesc] = useState('');
  const [healthPhoto, setHealthPhoto] = useState<string>('');
  const [savingHealth, setSavingHealth] = useState(false);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);

  const [fetchedCareGuide, setFetchedCareGuide] = useState<PlantCareGuide | null>(null);
  const [careGuideLoading, setCareGuideLoading] = useState(false);
  const [careGuideError, setCareGuideError] = useState<string | null>(null);
  const [resolvedPhotoMeta, setResolvedPhotoMeta] = useState<ClientResolvedPlantImage | null>(null);
  const autoFilledPlantRef = useRef<string | null>(null);

  const hasStoredFullCareGuide = Boolean(
    profile.botanicalTheoryNote &&
      profile.fertilizerPauseNote &&
      profile.pruningGuidance &&
      profile.beginnerTips &&
      profile.beginnerTips.length > 0,
  );

  const derivedCareGuide: PlantCareGuide | null = useMemo(() => {
    if (fetchedCareGuide) return fetchedCareGuide;
    if (!hasStoredFullCareGuide) return null;
    const cat =
      plant.plantCategory === 'fruits' ||
      plant.plantCategory === 'vegetables' ||
      plant.plantCategory === 'flowers' ||
      plant.plantCategory === 'indoor_foliage' ||
      plant.plantCategory === 'herbs' ||
      plant.plantCategory === 'succulents_cacti'
        ? plant.plantCategory
        : 'indoor_foliage';
    return {
      plantKey: plant.id,
      commonName: plant.commonName,
      localizedCommonName: plant.localizedCommonName || plant.commonName,
      scientificName: plant.scientificName,
      family: plant.family,
      botanicalTheoryNote: profile.botanicalTheoryNote || '',
      plantCategory: cat,
      indoorOutdoor: plant.indoorOutdoor,
      lightNeeds: inferLightNeedFromText(profile.sunlight),
      watering: {
        frequencyDays: profile.wateringIntervalDays,
        amount: profile.wateringAmount || 'Water until excess drains cleanly from the pot base.',
        summary:
          profile.wateringSummary ||
          `Water roughly every ${profile.wateringIntervalDays} days when top soil feels dry.`,
        weatherAdjustmentHints:
          profile.wateringWeatherHints ||
          'Delay during rain or high humidity; check soil a day earlier during heatwaves.',
      },
      sunlight: {
        summary: profile.sunlight,
        placementAdvice:
          profile.sunlightPlacementAdvice || `Currently placed in ${plant.confirmedLocation}.`,
      },
      soilMix: profile.soilType || 'Well-draining potting mix',
      fertilization: {
        frequencyDays: profile.fertilizingIntervalDays,
        fertilizerType: profile.fertilizerType || 'Balanced houseplant food',
        scheduleNote:
          profile.fertilizerScheduleNote ||
          `Feed lightly every ${profile.fertilizingIntervalDays} days during active growth.`,
        whenToPause: profile.fertilizerPauseNote || 'Pause during cool winter dormancy or stress.',
      },
      pruning: {
        intervalDays: profile.pruningIntervalDays,
        guidance: profile.pruningGuidance || 'Snip yellow or dry leaves cleanly near the base.',
      },
      humidity: profile.humidity || '45%–60%',
      temperatureRange: profile.temperatureRange || '18°C–30°C',
      pestInspectionDays: profile.pestInspectionDays,
      petSafe: !profile.toxicityWarnings || profile.toxicityWarnings.length === 0,
      toxicityWarnings: profile.toxicityWarnings || [],
      beginnerTips: profile.beginnerTips || [],
      dataSourceTier: 'supabase_cache',
      sourceBadge:
        profile.careGuideSourceBadge || (isHi ? 'AI देखभाल गाइड' : 'AI Care Guide'),
      sources: (profile.researchSources || []).map((s) => ({
        title: s.title,
        url: s.url,
        publisher: s.publisher,
      })),
      language,
      cached: true,
      generatedAt: profile.lastResearchedAt || new Date().toISOString(),
    };
  }, [fetchedCareGuide, hasStoredFullCareGuide, isHi, language, plant, profile]);

  const loadProfileCareGuide = async (forceRefresh = false) => {
    setCareGuideLoading(true);
    setCareGuideError(null);
    try {
      const guide = onAutoFillCareGuide
        ? await onAutoFillCareGuide({
            commonName: plant.localizedCommonName || plant.commonName,
            scientificName: plant.scientificName,
            category: plant.plantCategory,
            environmentNote: `${plant.confirmedLocation} (${plant.indoorOutdoor})`,
            language,
            forceRefresh,
            plantId: plant.id,
            applyFrequencyToPlant: forceRefresh,
          })
        : await fetchAiPlantCareGuideApi({
            commonName: plant.localizedCommonName || plant.commonName,
            scientificName: plant.scientificName,
            category: plant.plantCategory,
            environmentNote: `${plant.confirmedLocation} (${plant.indoorOutdoor})`,
            language,
            forceRefresh,
          });
      setFetchedCareGuide(guide);
      if (forceRefresh && guide.watering?.frequencyDays) {
        setWateringDays(guide.watering.frequencyDays);
      }
      if (guide.watering?.amount) setWateringAmount(guide.watering.amount);
      if (guide.sunlight?.summary) setSunlight(guide.sunlight.summary);
      if (guide.fertilization?.frequencyDays) setFertilizingDays(guide.fertilization.frequencyDays);
      if (guide.fertilization?.fertilizerType) setFertilizerType(guide.fertilization.fertilizerType);
      if (guide.pruning?.intervalDays) setPruningDays(guide.pruning.intervalDays);
      if (guide.soilMix) setSoilType(guide.soilMix);
      if (guide.humidity) setHumidity(guide.humidity);
      if (guide.temperatureRange) setTemperatureRange(guide.temperatureRange);
    } catch (err) {
      setCareGuideError(
        sanitizeClientErrorMessage(
          err instanceof Error ? err.message : FRIENDLY_AI_BUSY_TEXT,
          FRIENDLY_AI_BUSY_TEXT,
        ),
      );
    } finally {
      setCareGuideLoading(false);
    }
  };

  useEffect(() => {
    setFetchedCareGuide(null);
    setCareGuideError(null);
    setResolvedPhotoMeta(null);
    if (!hasStoredFullCareGuide && autoFilledPlantRef.current !== plant.id) {
      autoFilledPlantRef.current = plant.id;
      void loadProfileCareGuide(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plant.id, language]);

  const plantTasks = tasks.filter((x) => x.plantId === plant.id);
  const plantHealth = healthEntries.filter((x) => x.plantId === plant.id);
  const effectiveToday = todayStr || formatLocalDate(new Date());
  const primaryWaterTask =
    plantTasks.find((tk) => tk.taskType === 'watering') || plantTasks[0];
  const plantConditionStatus = useMemo(
    () =>
      computePlantHappiness({
        plant,
        careLogs,
        careTask: primaryWaterTask,
        healthEntries,
        plantScans,
        careProfile: profile,
        weatherCache,
        todayStr: effectiveToday,
      }),
    [careLogs, effectiveToday, healthEntries, plant, plantScans, primaryWaterTask, profile, weatherCache],
  );
  const plantLightLevel = inferLightNeedFromText(sunlight);
  const locationLightFit = evaluateLocationLightFit(
    confirmedLocation,
    plantLightLevel,
    plant.localizedCommonName || plant.commonName,
  );
  const isPresetLocation = HOME_LOCATION_PRESETS.some((p) => p.name === confirmedLocation);

  const handleSaveProfile = async () => {
    setSaving(true);
    setSavedToast(null);
    try {
      const overrides = {
        ...(profile.userOverrides || {}),
        wateringIntervalDays: Number(wateringDays),
        sunlight,
        fertilizingIntervalDays: Number(fertilizingDays),
        potSize,
        confirmedLocation,
      };
      await onUpdateProfile(
        plant.id,
        {
          confirmedLocation,
          indoorOutdoor,
          growthStage,
          notes,
        },
        {
          wateringIntervalDays: Math.max(1, Number(wateringDays) || 7),
          wateringAmount,
          preferredWateringTime,
          soilMoisturePreference,
          seasonalAdjustment,
          sunlight,
          fertilizingIntervalDays: Math.max(7, Number(fertilizingDays) || 30),
          fertilizerType,
          pruningIntervalDays: Math.max(7, Number(pruningDays) || 60),
          repottingMonths: Math.max(1, Number(repottingMonths) || 12),
          pestInspectionDays: Math.max(3, Number(pestInspectionDays) || 14),
          potSize,
          soilType,
          drainage,
          humidity,
          temperatureRange,
          userOverrides: overrides,
        },
        `Recalculated for ${plant.commonName} (${confirmedLocation}, ${potSize}).`,
      );
      setSavedToast('Care profile saved and future schedule recalculated.');
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateResearch = async () => {
    setResearching(true);
    setResearchError(null);
    try {
      await onRefreshResearch(plant.id, language);
      setActiveTab('sources');
    } catch (err) {
      setResearchError(
        sanitizeClientErrorMessage(
          err instanceof Error ? err.message : t('common.errorNetwork'),
          t('common.errorNetwork'),
        ),
      );
    } finally {
      setResearching(false);
    }
  };

  const handleHealthPhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 960, 0.78);
      setHealthPhoto(compressed.dataUrl);
    } finally {
      e.target.value = '';
    }
  };

  const handleSubmitHealth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!healthDesc.trim()) return;
    setSavingHealth(true);
    try {
      await onAddHealthEntry({
        plantId: plant.id,
        eventDate,
        issueType,
        severity,
        description: healthDesc.trim(),
        photoDataUrl: healthPhoto || undefined,
      });
      setHealthDesc('');
      setHealthPhoto('');
    } finally {
      setSavingHealth(false);
    }
  };

  const getSettingProvenance = (field: string, currentVal: string | number) => {
    if (profile.userOverrides && profile.userOverrides[field] === currentVal) {
      return t('plants.sourceBadgeUser');
    }
    if (profile.researchDefaults && profile.researchDefaults[field] === currentVal) {
      return t('plants.sourceBadgeResearch');
    }
    return t('plants.sourceBadgeAi');
  };

  return (
    <div className="space-y-3.5 sm:space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-[#1F4E3D] dark:text-[#9BB39E] hover:underline min-h-[44px]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>{t('plants.title')}</span>
        </button>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            disabled={researching}
            onClick={() => void handleUpdateResearch()}
            className="inline-flex items-center gap-2 rounded-xl bg-[#EBF0EA] dark:bg-[#223028] px-4 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] hover:bg-[#DDE6DC] min-h-[44px] disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${researching ? 'animate-spin' : ''}`} />
            <span>{researching ? t('plants.researching') : t('plants.updateResearch')}</span>
          </button>

          <button
            type="button"
            onClick={async () => {
              await onDeletePlant(plant.id);
              onBack();
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#C26A4A]/40 px-3.5 py-2 text-xs font-semibold text-[#C26A4A] hover:bg-[#FDF2EE] dark:hover:bg-[#3A211A] min-h-[44px]"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t('plants.deletePlant')}</span>
          </button>
        </div>
      </div>

      {/* Top Identity Header — Common Name First + Expandable Scientific Details */}
      <section className="rounded-2xl sm:rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 flex flex-col sm:flex-row gap-3.5 sm:gap-5 items-start">
        <div className="w-full sm:w-52 shrink-0 space-y-1.5">
          <PlantImage
            commonName={displayCommonName}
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
            alt={displayCommonName}
            lazy={false}
            aspectClassName="aspect-[4/3]"
            className="w-full rounded-2xl"
            onResolvedImage={(res) => {
              setResolvedPhotoMeta(res);
              onCachePlantImage?.(plant.id, res.imageUrl, res);
            }}
          />
          {(() => {
            const author = resolvedPhotoMeta?.author || plant.imageAuthor;
            const license = resolvedPhotoMeta?.license || plant.imageLicense;
            const attribution = resolvedPhotoMeta?.attribution || plant.imageAttribution;
            const attributionUrl = resolvedPhotoMeta?.attributionUrl || plant.imageAttributionUrl;
            const label = attribution || [author ? `Photo: ${author}` : '', license].filter(Boolean).join(' · ');
            if (!label) return null;
            return (
              <p
                data-testid="plant-photo-attribution"
                className="text-[11px] leading-snug text-[#526057] dark:text-[#9BB39E] px-0.5 break-words"
              >
                {attributionUrl ? (
                  <a
                    href={attributionUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:underline inline-flex items-center gap-1"
                  >
                    <span>{label}</span>
                    <ExternalLink className="w-2.5 h-2.5 shrink-0 inline" />
                  </a>
                ) : (
                  label
                )}
              </p>
            );
          })()}
        </div>
        <div className="space-y-2 min-w-0 flex-1">
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {displayCommonName}
          </h1>
          <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
            {confirmedLocation} · {indoorOutdoor} · {growthStage} ·{' '}
            {isHi ? 'पिछला पानी:' : 'Last watered:'}{' '}
            <span className="font-mono-tabular">
              {plant.lastWateredAt
                ? `${plant.lastWateredDate || plant.lastWateredAt.slice(0, 10)} · ${formatDateTime12h(plant.lastWateredAt, language)}`
                : plant.lastWateredDate || (isHi ? 'अभी दर्ज नहीं' : 'Not logged')}
            </span>
          </p>
          <ScientificDetailsToggle
            commonName={displayCommonName}
            scientificName={plant.scientificName}
            family={plant.family}
            language={language}
          />
          <div
            data-testid="plant-profile-condition-status"
            data-health-tier={plantConditionStatus.tier}
            className={`rounded-2xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
              plantConditionStatus.tier === 'unassessed'
                ? 'border-dashed border-[#8E9B92]/55 bg-[#FAF8F3] dark:bg-[#111714] text-[#526057] dark:text-[#B9C5BD]'
                : plantConditionStatus.tier === 'needs_attention'
                ? 'border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] text-[#9A3412] dark:text-[#FCA5A5]'
                : plantConditionStatus.tier === 'needs_boost'
                ? 'border-[#D97706]/35 bg-[#FEF8ED] dark:bg-[#2C2415] text-[#92400E] dark:text-[#FCD34D]'
                : 'border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#1E2E24] text-[#1F4E3D] dark:text-[#D9E5DC]'
            }`}
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              {plantConditionStatus.tier === 'unassessed' ? (
                <HelpCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : plantConditionStatus.tier === 'needs_attention' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              ) : (
                <Heart className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div className="min-w-0 space-y-0.5">
                <p className="font-semibold">
                  {isHi ? plantConditionStatus.labelHi : plantConditionStatus.labelEn}
                  {plantConditionStatus.score !== null && (
                    <span className="ml-1.5 font-mono-tabular">({plantConditionStatus.score}%)</span>
                  )}
                </p>
                <p className="text-[11px] opacity-90 leading-snug">
                  {isHi ? plantConditionStatus.messageHi : plantConditionStatus.messageEn}
                </p>
              </div>
            </div>
            {(plantConditionStatus.tier === 'unassessed' ||
              plantConditionStatus.tier === 'needs_attention') && (
              <button
                type="button"
                onClick={() => setActiveTab('health')}
                className="rounded-xl border border-current/25 bg-white/80 dark:bg-[#1A231E] px-3 py-1.5 text-[11px] font-semibold min-h-[38px] shrink-0 hover:bg-white"
              >
                {isHi ? 'स्वास्थ्य जांच जोड़ें' : 'Log health check'}
              </button>
            )}
          </div>
          {profile.toxicityWarnings && profile.toxicityWarnings.length > 0 && (
            <p className="text-xs font-medium text-[#C26A4A] flex items-center gap-1.5 pt-1">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{profile.toxicityWarnings.join(' ')}</span>
            </p>
          )}
          <div className="pt-1">
            <ExplainSimplyButton
              language={language}
              topic={`How do I take care of ${displayCommonName}?`}
              context={`Species: ${plant.scientificName}, Location: ${confirmedLocation}, Sunlight: ${sunlight}, Water every ${wateringDays} days, Soil: ${soilType}`}
              fallbackCareText={(() => {
                const g = getPlainLanguageCareGuide({
                  commonName: displayCommonName,
                  wateringDays,
                  sunlight,
                  soilType,
                  location: confirmedLocation,
                  language,
                });
                return `${g.watering} ${g.light} ${g.soil}`;
              })()}
            />
          </div>
        </div>
      </section>

      {researchError && (
        <div className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] p-3 text-xs text-[#C26A4A]">
          {sanitizeClientErrorMessage(researchError)}
        </div>
      )}
      {savedToast && (
        <div className="rounded-xl bg-[#EBF0EA] dark:bg-[#223028] p-3 text-xs font-medium text-[#1F4E3D] dark:text-[#D9E5DC]">
          {savedToast}
        </div>
      )}

      {/* 6 Profile Tabs */}
      <div
        role="tablist"
        aria-label={isHi ? 'पौधे के विवरण टैब' : 'Plant profile tabs'}
        data-testid="plant-profile-tablist"
        className="flex flex-nowrap lg:flex-wrap items-center gap-1.5 sm:gap-2 p-1.5 rounded-2xl bg-[#F3EFE6] dark:bg-[#1A231E] border border-[#E4DDD0] dark:border-[#2A3830] overflow-x-auto snap-x snap-mandatory scroll-px-1.5 no-scrollbar"
      >
        {(
          [
            { id: 'overview', label: t('plants.tabs.overview'), icon: Leaf },
            { id: 'care', label: t('plants.tabs.care'), icon: Sliders },
            { id: 'environment', label: t('plants.tabs.environment'), icon: Save },
            { id: 'schedule', label: t('plants.tabs.schedule'), icon: Calendar },
            { id: 'health', label: t('plants.tabs.health'), icon: HeartPulse },
            { id: 'sources', label: t('plants.tabs.sources'), icon: BookOpen },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`snap-start shrink-0 inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap min-h-[44px] lg:min-h-[40px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
                active
                  ? 'bg-white dark:bg-[#223028] text-[#1D2923] dark:text-[#F3EFE6] shadow-xs ring-1 ring-[#123524]/15 dark:ring-[#9BB39E]/25'
                  : 'text-[#526057] dark:text-[#B9C5BD] hover:text-[#1D2923] dark:hover:text-[#F3EFE6]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
              {tab.id === 'health' && plantHealth.length > 0 && (
                <span className="font-mono-tabular text-[11px] opacity-75">({plantHealth.length})</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Tab 1: Overview */}
      {activeTab === 'overview' && (() => {
        const plainGuide = getPlainLanguageCareGuide({
          commonName: displayCommonName,
          wateringDays,
          sunlight,
          soilType,
          humidity,
          location: confirmedLocation,
          language,
        });
        return (
        <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 sm:p-6 space-y-3.5 sm:space-y-5">
          {derivedCareGuide || careGuideLoading || careGuideError ? (
            <AiCareGuideCard
              guide={derivedCareGuide}
              loading={careGuideLoading}
              error={careGuideError}
              language={language}
              onRefresh={() => void loadProfileCareGuide(true)}
            />
          ) : (
            <div className="space-y-2.5">
              <h2 className="font-display text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {isHi ? 'सरल देखभाल गाइड' : 'Simple Care Guide'}
              </h2>
              <div className="grid sm:grid-cols-2 gap-2.5 sm:gap-3 text-xs">
                <div className="p-3 sm:p-3.5 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] space-y-1">
                  <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                    {isHi ? 'पानी देना' : 'Watering'} ·{' '}
                    <span className="font-mono-tabular">
                      {isHi ? `हर ${wateringDays} दिन` : `Every ${wateringDays}d`}
                    </span>
                  </p>
                  <p className="text-[#1D2923] dark:text-[#E5EBE7] leading-relaxed">{plainGuide.watering}</p>
                </div>
                <div className="p-3 sm:p-3.5 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] space-y-1">
                  <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                    {isHi ? 'धूप और रोशनी' : 'Light'}
                  </p>
                  <p className="text-[#1D2923] dark:text-[#E5EBE7] leading-relaxed">{plainGuide.light}</p>
                </div>
                <div className="p-3 sm:p-3.5 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] space-y-1">
                  <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                    {isHi ? 'मिट्टी और गमला' : 'Soil & Pot'}
                  </p>
                  <p className="text-[#1D2923] dark:text-[#E5EBE7] leading-relaxed">{plainGuide.soil}</p>
                </div>
                <div className="p-3 sm:p-3.5 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] space-y-1">
                  <p className="font-semibold text-[#8B4D35] dark:text-[#E5B8A5]">
                    {isHi ? 'समस्या पहचानें' : 'Quick Troubleshooting'}
                  </p>
                  <p className="text-[#1D2923] dark:text-[#E5EBE7] leading-relaxed">{plainGuide.troubleshooting}</p>
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 min-[420px]:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4 text-xs">
            <div className="p-3.5 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830]">
              <p className="text-[#526057] dark:text-[#9BB39E]">{isHi ? 'पानी अंतराल' : 'Watering Interval'}</p>
              <p className="mt-1 font-mono-tabular text-base font-semibold">
                {isHi ? `हर ${wateringDays} दिन` : `Every ${wateringDays} days`}
              </p>
              <p className="mt-1 text-[11px] text-[#6B7A71]">
                {getSettingProvenance('wateringIntervalDays', wateringDays)}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830]">
              <p className="text-[#526057] dark:text-[#9BB39E]">{isHi ? 'धूप' : 'Sunlight'}</p>
              <p className="mt-1 text-sm font-semibold">{sunlight}</p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830]">
              <p className="text-[#526057] dark:text-[#9BB39E]">{isHi ? 'नमी और तापमान' : 'Humidity & Temp'}</p>
              <p className="mt-1 text-sm font-semibold">
                {humidity} · {temperatureRange}
              </p>
            </div>
            <div className="p-3.5 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830]">
              <p className="text-[#526057] dark:text-[#9BB39E]">{isHi ? 'खाद' : 'Fertilizing'}</p>
              <p className="mt-1 font-mono-tabular text-base font-semibold">
                {isHi ? `हर ${fertilizingDays} दिन` : `Every ${fertilizingDays} days`}
              </p>
            </div>
          </div>

          <PlantHistoryFrequencyChart
            plant={plant}
            profile={profile}
            careLogs={careLogs}
            healthEntries={healthEntries}
            plantScans={plantScans}
            todayStr={effectiveToday}
            language={language}
            onLogHealthCheck={() => setActiveTab('health')}
          />

          {/* Interactive Location in My Home + Light-Level Hint */}
          <div className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 space-y-3">
            <div className="grid sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-1">
                  Location in my home
                </label>
                <select
                  value={isPresetLocation ? confirmedLocation : '__custom__'}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val !== '__custom__') setConfirmedLocation(val);
                    else if (isPresetLocation) setConfirmedLocation('');
                  }}
                  className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-2 text-sm min-h-[42px]"
                >
                  {HOME_LOCATION_PRESETS.map((preset) => (
                    <option key={preset.name} value={preset.name}>
                      {preset.name} ({preset.lightLabel})
                    </option>
                  ))}
                  <option value="__custom__">Custom room or spot...</option>
                </select>
              </div>
              {!isPresetLocation && (
                <div>
                  <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                    Custom room / window name
                  </label>
                  <input
                    type="text"
                    value={confirmedLocation}
                    onChange={(e) => setConfirmedLocation(e.target.value)}
                    placeholder="e.g., East Kitchen Counter"
                    className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-2 text-sm min-h-[42px]"
                  />
                </div>
              )}
            </div>
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                locationLightFit.fitStatus === 'optimal'
                  ? 'border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#1E2E24] text-[#1F4E3D] dark:text-[#D9E5DC]'
                  : locationLightFit.fitStatus === 'acceptable'
                  ? 'border-[#D97706]/35 bg-[#FEF8ED] dark:bg-[#2C2415] text-[#92400E] dark:text-[#FCD34D]'
                  : 'border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] text-[#9A3412] dark:text-[#FCA5A5]'
              }`}
            >
              <span className="font-semibold">Light-Level Hint ({locationLightFit.roomLightLabel}): </span>
              <span>{locationLightFit.hintText}</span>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-1.5">
              Additional care notes
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3 text-sm"
            />
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveProfile()}
                className="rounded-xl bg-[#1F4E3D] px-4 py-2 text-xs font-semibold text-[#FAF8F3] min-h-[42px]"
              >
                {saving ? t('common.loading') : t('plants.saveProfile')}
              </button>
            </div>
          </div>
        </section>
        );
      })()}

      {/* Tab 2: Care Requirements */}
      {activeTab === 'care' && (
        <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-4 sm:space-y-5">
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Watering interval (days) · <span className="text-[#1F4E3D] dark:text-[#9BB39E]">{getSettingProvenance('wateringIntervalDays', wateringDays)}</span>
              </label>
              <input
                type="number"
                min={1}
                max={180}
                value={wateringDays}
                onChange={(e) => setWateringDays(Number(e.target.value))}
                className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Preferred watering time ({formatTime12h(preferredWateringTime, language)})
              </label>
              <input
                type="time"
                value={preferredWateringTime}
                onChange={(e) => setPreferredWateringTime(e.target.value)}
                className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Sunlight exposure
              </label>
              <select
                value={sunlight}
                onChange={(e) => setSunlight(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              >
                <option value="Full sunlight">Full sunlight</option>
                <option value="Partial sunlight">Partial sunlight</option>
                <option value="Bright indirect sunlight">Bright indirect sunlight</option>
                <option value="Low light">Low light</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Watering quantity & method
              </label>
              <input
                type="text"
                value={wateringAmount}
                onChange={(e) => setWateringAmount(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Soil moisture preference
              </label>
              <input
                type="text"
                value={soilMoisturePreference}
                onChange={(e) => setSoilMoisturePreference(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Fertilizing frequency (days)
              </label>
              <input
                type="number"
                min={7}
                max={365}
                value={fertilizingDays}
                onChange={(e) => setFertilizingDays(Number(e.target.value))}
                className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Fertilizer type
              </label>
              <input
                type="text"
                value={fertilizerType}
                onChange={(e) => setFertilizerType(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Pruning frequency (days)
              </label>
              <input
                type="number"
                min={7}
                max={365}
                value={pruningDays}
                onChange={(e) => setPruningDays(Number(e.target.value))}
                className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Pest inspection frequency (days)
              </label>
              <input
                type="number"
                min={3}
                max={180}
                value={pestInspectionDays}
                onChange={(e) => setPestInspectionDays(Number(e.target.value))}
                className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Repotting cycle (months)
              </label>
              <input
                type="number"
                min={3}
                max={60}
                value={repottingMonths}
                onChange={(e) => setRepottingMonths(Number(e.target.value))}
                className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Seasonal adjustment notes
              </label>
              <input
                type="text"
                value={seasonalAdjustment}
                onChange={(e) => setSeasonalAdjustment(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveProfile()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-5 py-2.5 text-xs font-semibold text-[#FAF8F3] min-h-[44px]"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? t('common.loading') : t('plants.saveProfile')}</span>
            </button>
          </div>
        </section>
      )}

      {/* Tab 3: My Environment */}
      {activeTab === 'environment' && (
        <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-4 sm:space-y-5">
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Location in my home
              </label>
              <select
                value={isPresetLocation ? confirmedLocation : '__custom__'}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val !== '__custom__') setConfirmedLocation(val);
                  else if (isPresetLocation) setConfirmedLocation('');
                }}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm min-h-[42px]"
              >
                {HOME_LOCATION_PRESETS.map((preset) => (
                  <option key={preset.name} value={preset.name}>
                    {preset.name} ({preset.lightLabel})
                  </option>
                ))}
                <option value="__custom__">Custom room...</option>
              </select>
              {!isPresetLocation && (
                <input
                  type="text"
                  value={confirmedLocation}
                  onChange={(e) => setConfirmedLocation(e.target.value)}
                  placeholder="Enter custom spot..."
                  className="mt-2 w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
                />
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Indoor / Outdoor
              </label>
              <select
                value={indoorOutdoor}
                onChange={(e) => setIndoorOutdoor(e.target.value as Plant['indoorOutdoor'])}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              >
                <option value="indoor">Indoor</option>
                <option value="outdoor">Outdoor</option>
                <option value="both">Indoor / Outdoor</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Growth stage
              </label>
              <select
                value={growthStage}
                onChange={(e) => setGrowthStage(e.target.value as Plant['growthStage'])}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              >
                <option value="seedling">Seedling</option>
                <option value="young">Young</option>
                <option value="mature">Mature</option>
                <option value="flowering">Flowering</option>
                <option value="dormant">Dormant</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Pot size (affects drying rate)
              </label>
              <select
                value={potSize}
                onChange={(e) => setPotSize(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              >
                <option value="Small (10-14 cm)">Small (10-14 cm)</option>
                <option value="Medium (18-24 cm)">Medium (18-24 cm)</option>
                <option value="Large (28+ cm)">Large (28+ cm)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Soil type
              </label>
              <input
                type="text"
                value={soilType}
                onChange={(e) => setSoilType(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Drainage
              </label>
              <input
                type="text"
                value={drainage}
                onChange={(e) => setDrainage(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Ambient humidity
              </label>
              <input
                type="text"
                value={humidity}
                onChange={(e) => setHumidity(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                Temperature environment
              </label>
              <input
                type="text"
                value={temperatureRange}
                onChange={(e) => setTemperatureRange(e.target.value)}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveProfile()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-5 py-2.5 text-xs font-semibold text-[#FAF8F3] min-h-[44px]"
            >
              <Save className="w-4 h-4" />
              <span>{saving ? t('common.loading') : t('plants.saveProfile')}</span>
            </button>
          </div>
        </section>
      )}

      {/* Tab 4: My Schedule */}
      {activeTab === 'schedule' && (
        <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-3">
          {plantTasks.length === 0 ? (
            <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">{t('planner.emptyQueue')}</p>
          ) : (
            <div className="divide-y divide-[#E4DDD0] dark:divide-[#2A3830]">
              {plantTasks.map((task) => (
                <div key={task.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                      {t(`taskTypes.${task.taskType}`)} ·{' '}
                      <span className="font-mono-tabular">
                        {task.scheduledDate} · {formatTime12h(task.recommendedTime, language)}
                      </span>
                    </p>
                    <p className="text-xs text-[#526057] dark:text-[#B9C5BD] mt-0.5">{task.instructions}</p>
                    {task.weatherAdjusted && !task.weatherOverrideKept && (
                      <p className="text-xs font-medium text-[#1F4E3D] dark:text-[#9BB39E] mt-0.5">
                        {getLocalizedAdjustmentReason(task, language)}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[#526057] dark:text-[#9BB39E]">{t(`status.${task.status}`)}</span>
                    {task.status !== 'completed' && (
                      <button
                        type="button"
                        data-sound="none"
                        onClick={() => void onCompleteTask(task)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#EBF0EA] dark:bg-[#223028] px-3.5 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[44px]"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{t('planner.markComplete')}</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab 5: Health History */}
      {activeTab === 'health' && (
        <div className="space-y-4 sm:space-y-5">
          <PlantHistoryFrequencyChart
            plant={plant}
            profile={profile}
            careLogs={careLogs}
            healthEntries={healthEntries}
            plantScans={plantScans}
            todayStr={effectiveToday}
            language={language}
          />

          <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {t('plants.health.addEntry')}
              </h2>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD] mt-0.5">
                {t('plants.health.subtitle')}
              </p>
            </div>

            <form onSubmit={(e) => void handleSubmitHealth(e)} className="space-y-4">
              <div className="grid sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                    {t('plants.health.dateLabel')}
                  </label>
                  <input
                    type="date"
                    required
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className="w-full font-mono-tabular rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                    {t('plants.health.typeLabel')}
                  </label>
                  <select
                    value={issueType}
                    onChange={(e) => setIssueType(e.target.value as HealthIssueType)}
                    className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
                  >
                    {(
                      [
                        'pest_infestation',
                        'disease',
                        'wilting',
                        'nutrient_deficiency',
                        'recovery_progress',
                        'other',
                      ] as HealthIssueType[]
                    ).map((ht) => (
                      <option key={ht} value={ht}>
                        {t(`plants.health.types.${ht}`)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                    {t('plants.health.severityLabel')}
                  </label>
                  <select
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value as 'low' | 'moderate' | 'high')}
                    className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-sm"
                  >
                    {(['low', 'moderate', 'high'] as const).map((sev) => (
                      <option key={sev} value={sev}>
                        {t(`plants.health.severities.${sev}`)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#526057] dark:text-[#B9C5BD] mb-1">
                  {t('plants.health.descLabel')}
                </label>
                <textarea
                  required
                  rows={3}
                  value={healthDesc}
                  onChange={(e) => setHealthDesc(e.target.value)}
                  placeholder="Describe leaf spots, pests spotted, soil odor, wilting, or recovery signs..."
                  className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3 text-sm"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => healthPhotoRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-3.5 py-2 text-xs font-medium min-h-[44px]"
                  >
                    <ImagePlus className="w-4 h-4" />
                    <span>{t('plants.health.photoLabel')}</span>
                  </button>
                  <input
                    ref={healthPhotoRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => void handleHealthPhotoSelect(e)}
                    className="hidden"
                  />
                  {healthPhoto && (
                    <div className="flex items-center gap-2">
                      <PlantImage
                        userPhotoUrl={healthPhoto}
                        commonName={displayCommonName}
                        scientificName={plant.scientificName}
                        category={plant.plantCategory}
                        alt="Health entry attachment"
                        lazy={false}
                        aspectClassName="aspect-square"
                        className="w-10 h-10 rounded-lg border border-[#E4DDD0] shrink-0"
                      />
                      <button
                        type="button"
                        onClick={() => setHealthPhoto('')}
                        className="text-xs text-[#C26A4A] underline min-h-[44px] px-1.5"
                      >
                        Remove
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={savingHealth}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-5 py-2.5 text-xs font-semibold text-[#FAF8F3] min-h-[44px] disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingHealth ? t('common.loading') : t('plants.health.saveEntry')}</span>
                </button>
              </div>
            </form>
          </section>

          {/* Chronological Timeline */}
          <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-4">
            <h3 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {t('plants.health.title')}
            </h3>
            {plantHealth.length === 0 ? (
              <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">{t('plants.health.empty')}</p>
            ) : (
              <div className="divide-y divide-[#E4DDD0] dark:divide-[#2A3830]">
                {plantHealth.map((entry) => (
                  <article key={entry.id} className="py-4 flex flex-col sm:flex-row gap-4 justify-between">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#526057] dark:text-[#B9C5BD]">
                        <span className="font-mono-tabular font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                          {entry.eventDate}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                          {t(`plants.health.types.${entry.issueType}`)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{t(`plants.health.severities.${entry.severity}`)}</span>
                        <span aria-hidden="true">·</span>
                        <span className={entry.resolved ? 'text-[#1F4E3D] dark:text-[#9BB39E]' : 'text-[#C26A4A]'}>
                          {entry.resolved ? t('plants.health.resolved') : t('plants.health.active')}
                        </span>
                      </div>
                      <p className="text-sm text-[#1D2923] dark:text-[#F3EFE6] leading-relaxed">
                        {entry.description}
                      </p>
                      <div className="flex flex-wrap gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => void onToggleHealthResolved(entry.id, !entry.resolved)}
                          className="text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E] hover:underline"
                        >
                          {entry.resolved ? 'Reopen issue' : t('plants.health.markResolved')}
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteHealthEntry(entry.id)}
                          className="text-xs text-[#C26A4A] hover:underline"
                        >
                          {t('common.delete')}
                        </button>
                      </div>
                    </div>

                    {entry.photoDataUrl && (
                      <button
                        type="button"
                        onClick={() => setZoomPhoto(entry.photoDataUrl!)}
                        className="w-24 h-24 rounded-xl overflow-hidden border border-[#E4DDD0] dark:border-[#2A3830] shrink-0"
                      >
                        <PlantImage
                          userPhotoUrl={entry.photoDataUrl}
                          commonName={displayCommonName}
                          scientificName={plant.scientificName}
                          category={plant.plantCategory}
                          alt="Health log photo"
                          aspectClassName="aspect-square"
                          className="w-full h-full"
                        />
                      </button>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 6: Research Sources */}
      {activeTab === 'sources' && (
        <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-4 sm:space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                RESEARCH SOURCES
              </h2>
              {profile.lastResearchedAt && (
                <p className="text-xs text-[#526057] dark:text-[#B9C5BD] font-mono-tabular">
                  {t('plants.retrievedOn')}: {profile.lastResearchedAt.slice(0, 10)}
                </p>
              )}
            </div>
            <button
              type="button"
              disabled={researching}
              onClick={() => void handleUpdateResearch()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-4 py-2 text-xs font-semibold text-[#FAF8F3] min-h-[44px]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${researching ? 'animate-spin' : ''}`} />
              <span>{t('plants.updateResearch')}</span>
            </button>
          </div>

          {profile.sourceConflicts && profile.sourceConflicts.length > 0 && (
            <div className="rounded-xl border border-[#D97706]/35 bg-[#FEF8ED] dark:bg-[#2E2414] p-4 space-y-1.5">
              <p className="text-xs font-semibold text-[#B45309] dark:text-[#FBBF24]">
                {t('plants.conflictsTitle')}
              </p>
              {profile.sourceConflicts.map((conflict, idx) => (
                <p key={idx} className="text-xs text-[#526057] dark:text-[#E6D5B8]">
                  · {conflict}
                </p>
              ))}
            </div>
          )}

          {!profile.researchSources || profile.researchSources.length === 0 ? (
            <p className="text-sm text-[#526057] dark:text-[#B9C5BD]">{t('plants.noSources')}</p>
          ) : (
            <div className="divide-y divide-[#E4DDD0] dark:divide-[#2A3830]">
              {profile.researchSources.map((src, i) => (
                <div key={i} className="py-4 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">{src.title}</p>
                    <a
                      href={src.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E] hover:underline"
                    >
                      <span>{t('plants.openSource')}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                  <p className="text-xs text-[#526057] dark:text-[#9BB39E]">
                    {src.publisher} · {src.category.replace(/_/g, ' ')} · Confidence: {src.confidence} ·{' '}
                    <span className="font-mono-tabular">{src.retrievedAt.slice(0, 10)}</span>
                  </p>
                  <p className="text-xs sm:text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                    {src.extractedSummary}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {zoomPhoto && (
        <div
          onClick={() => setZoomPhoto(null)}
          className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-2xl max-h-[85dvh] rounded-2xl overflow-hidden">
            <PlantImage
              userPhotoUrl={zoomPhoto}
              commonName={displayCommonName}
              scientificName={plant.scientificName}
              category={plant.plantCategory}
              alt="Full health photo"
              lazy={false}
              aspectClassName="aspect-[4/3]"
              className="w-full max-h-[85dvh] rounded-2xl"
              imgClassName="object-contain bg-black/40"
            />
          </div>
        </div>
      )}
    </div>
  );
};
