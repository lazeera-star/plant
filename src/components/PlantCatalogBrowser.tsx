import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  Droplets,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sprout,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  HOME_LOCATION_PRESETS,
  LIGHT_LEVEL_LABELS,
  evaluateLocationLightFit,
} from '../lib/homeLocations';
import { sanitizeClientErrorMessage } from '../lib/apiClient';
import {
  getDisplayCommonName,
} from '../lib/botanicalPlainLanguage';
import {
  PLANT_TYPE_CATEGORIES,
  getCardTailoredCareTip,
  getPlantTypeCareTips,
  getPlantTypeCategoryLabel,
  inferPlantTypeCategory,
  matchesPlantTypeCategory,
  type PlantTypeCategoryId,
} from '../lib/catalogCategories';
import { computeNextDueDateOnDone, getLocalTodayYYYYMMDD } from '../lib/supabase';
import { fetchAiPlantCareGuideApi } from '../services/plantApiService';
import type {
  LightNeedLevel,
  PlantCareGuide,
  PlantCatalogItem,
  PlantDifficulty,
  SupportedLanguage,
} from '../types';
import { AiCareGuideCard } from './AiCareGuideCard';
import { ExplainSimplyButton } from './ExplainSimplyButton';
import { MobileBottomSheet } from './MobileBottomSheet';
import { PlantImage } from './PlantImage';
import { ScientificDetailsToggle } from './ScientificDetailsToggle';

export interface CatalogBatchSelection {
  catalogItem: PlantCatalogItem;
  nickname: string;
  confirmedLocation: string;
  indoorOutdoor: 'indoor' | 'outdoor' | 'both';
  taskType?: string;
  careGuide?: PlantCareGuide;
}

interface PlantCatalogBrowserProps {
  language?: SupportedLanguage;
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
  onDone: (createdPlantIds?: string[]) => void;
  onBack: () => void;
}

function defaultLocationForLight(light: LightNeedLevel): string {
  if (light === 'bright_direct') return 'Balcony';
  if (light === 'low') return 'Bedroom';
  if (light === 'medium') return 'Study / Home Office';
  return 'Living Room Window';
}

const FIT_CLASSES: Record<'optimal' | 'acceptable' | 'mismatch', string> = {
  optimal:
    'bg-[#EBF0EA] dark:bg-[#1E2E24] border-[#1F4E3D]/35 dark:border-[#9BB39E]/35 text-[#1F4E3D] dark:text-[#D9E5DC]',
  acceptable:
    'bg-[#FEF8ED] dark:bg-[#2C2415] border-[#D97706]/35 text-[#92400E] dark:text-[#FCD34D]',
  mismatch:
    'bg-[#FDF2EE] dark:bg-[#3A211A] border-[#C26A4A]/40 text-[#9A3412] dark:text-[#FCA5A5]',
};

// Plant visuals are rendered via <PlantImage> (user photo -> curated -> Wikipedia/Wikimedia -> botanical SVG)

export const PlantCatalogBrowser: React.FC<PlantCatalogBrowserProps> = ({
  language = 'en',
  catalogItems,
  liveSearchBusy,
  liveSearchError,
  onClearSearchError,
  onSearchCatalog,
  onAutoFillCareGuide,
  onAddMultiplePlants,
  onDone,
  onBack,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<PlantTypeCategoryId>('all');
  const [lightFilter, setLightFilter] = useState<'all' | LightNeedLevel>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<'all' | PlantDifficulty>('all');
  const [petSafeOnly, setPetSafeOnly] = useState(false);
  const [placementFilter, setPlacementFilter] = useState<'all' | 'indoor' | 'outdoor' | 'both'>('all');
  const [filtersSheetOpen, setFiltersSheetOpen] = useState(false);
  const [visibleCount, setVisibleCount] = useState(24);

  // Batch multi-select state: map of catalogId -> draft
  const [selectedDrafts, setSelectedDrafts] = useState<Record<string, CatalogBatchSelection>>({});
  const [submittingBatch, setSubmittingBatch] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);

  // Live search state feedback + inline quick result card
  const [liveResultNotice, setLiveResultNotice] = useState<string | null>(null);
  const [liveResultItem, setLiveResultItem] = useState<PlantCatalogItem | null>(null);
  const [editableQuickName, setEditableQuickName] = useState('');
  const [editableQuickWaterDays, setEditableQuickWaterDays] = useState(7);
  const [addingQuickResult, setAddingQuickResult] = useState(false);
  const [quickAddedDueDate, setQuickAddedDueDate] = useState<string | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const lastAutoSearchedRef = useRef<string>('');

  // Detail view state
  const [detailItem, setDetailItem] = useState<PlantCatalogItem | null>(null);
  const [detailNickname, setDetailNickname] = useState('');
  const [detailLocation, setDetailLocation] = useState('Living Room Window');
  const [detailCustomLocation, setDetailCustomLocation] = useState('');
  const [detailAdding, setDetailAdding] = useState(false);

  // AI Care Guide Auto-Fill state
  const [detailCareGuide, setDetailCareGuide] = useState<PlantCareGuide | null>(null);
  const [detailCareGuideBusy, setDetailCareGuideBusy] = useState(false);
  const [detailCareGuideError, setDetailCareGuideError] = useState<string | null>(null);
  const [liveCareGuide, setLiveCareGuide] = useState<PlantCareGuide | null>(null);
  const [liveCareGuideBusy, setLiveCareGuideBusy] = useState(false);
  const [liveCareGuideError, setLiveCareGuideError] = useState<string | null>(null);
  const detailGuideRunIdRef = useRef(0);
  const liveGuideRunIdRef = useRef(0);

  const categoryCounts = useMemo(() => {
    const counts: Record<PlantTypeCategoryId, number> = {
      all: catalogItems.length,
      fruits: 0,
      vegetables: 0,
      flowers: 0,
      indoor_foliage: 0,
      herbs: 0,
      succulents_cacti: 0,
    };
    for (const item of catalogItems) {
      counts[inferPlantTypeCategory(item)] += 1;
    }
    return counts;
  }, [catalogItems]);

  const activeCategoryTips = useMemo(
    () => getPlantTypeCareTips(categoryFilter, language),
    [categoryFilter, language],
  );

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return catalogItems.filter((item) => {
      if (!matchesPlantTypeCategory(item, categoryFilter)) return false;
      if (lightFilter !== 'all' && item.lightNeeds !== lightFilter) return false;
      if (difficultyFilter !== 'all' && item.difficulty !== difficultyFilter) return false;
      if (petSafeOnly && !item.petSafe) return false;
      if (placementFilter !== 'all' && item.indoorOutdoor !== placementFilter) return false;
      if (!q) return true;
      const friendlyName = getDisplayCommonName(item.commonName, item.scientificName, language).toLowerCase();
      return (
        friendlyName.includes(q) ||
        item.commonName.toLowerCase().includes(q) ||
        item.scientificName.toLowerCase().includes(q) ||
        (item.family || '').toLowerCase().includes(q) ||
        (item.category || '').toLowerCase().includes(q)
      );
    });
  }, [catalogItems, searchQuery, categoryFilter, lightFilter, difficultyFilter, petSafeOnly, placementFilter, language]);

  const draftList = useMemo(() => Object.values(selectedDrafts), [selectedDrafts]);

  const openDetail = (item: PlantCatalogItem) => {
    setDetailItem(item);
    setDetailNickname('');
    setDetailLocation(defaultLocationForLight(item.lightNeeds));
    setDetailCustomLocation('');
  };

  const toggleSelectItem = (item: PlantCatalogItem) => {
    setSelectedDrafts((prev) => {
      const next = { ...prev };
      if (next[item.id]) {
        delete next[item.id];
      } else {
        next[item.id] = {
          catalogItem: item,
          nickname: '',
          confirmedLocation: defaultLocationForLight(item.lightNeeds),
          indoorOutdoor: item.indoorOutdoor,
        };
      }
      return next;
    });
  };

  const updateDraft = (catalogId: string, patch: Partial<CatalogBatchSelection>) => {
    setSelectedDrafts((prev) => {
      const existing = prev[catalogId];
      if (!existing) return prev;
      return {
        ...prev,
        [catalogId]: { ...existing, ...patch },
      };
    });
  };

  const isHi = language === 'hi';

  const loadCareGuideForCatalogItem = useCallback(
    async (
      item: PlantCatalogItem,
      target: 'detail' | 'live',
      forceRefresh = false,
      envNote?: string,
    ) => {
      const displayName = getDisplayCommonName(item.commonName, item.scientificName, language);
      const runRef = target === 'detail' ? detailGuideRunIdRef : liveGuideRunIdRef;
      const runId = ++runRef.current;

      if (target === 'detail') {
        setDetailCareGuideBusy(true);
        setDetailCareGuideError(null);
        if (forceRefresh) setDetailCareGuide((prev) => prev);
      } else {
        setLiveCareGuideBusy(true);
        setLiveCareGuideError(null);
      }

      try {
        const resolver = onAutoFillCareGuide
          ? (p: {
              commonName: string;
              scientificName?: string;
              category?: string;
              environmentNote?: string;
              language: SupportedLanguage;
              forceRefresh?: boolean;
            }) => onAutoFillCareGuide(p)
          : fetchAiPlantCareGuideApi;

        const guide = await resolver({
          commonName: displayName,
          scientificName: item.scientificName,
          category: item.category,
          environmentNote: envNote,
          language,
          forceRefresh,
        });

        if (runRef.current !== runId) return;
        if (target === 'detail') {
          setDetailCareGuide(guide);
        } else {
          setLiveCareGuide(guide);
          if (guide.watering?.frequencyDays > 0) {
            setEditableQuickWaterDays(guide.watering.frequencyDays);
          }
        }
      } catch (err) {
        if (runRef.current !== runId) return;
        const msg = sanitizeClientErrorMessage(
          err instanceof Error ? err.message : 'Unable to auto-fill care guide right now.',
        );
        if (target === 'detail') {
          setDetailCareGuideError(msg);
        } else {
          setLiveCareGuideError(msg);
        }
      } finally {
        if (runRef.current === runId) {
          if (target === 'detail') setDetailCareGuideBusy(false);
          else setLiveCareGuideBusy(false);
        }
      }
    },
    [language, onAutoFillCareGuide],
  );

  useEffect(() => {
    if (!detailItem) {
      setDetailCareGuide(null);
      setDetailCareGuideError(null);
      return;
    }
    setDetailCareGuide(null);
    void loadCareGuideForCatalogItem(detailItem, 'detail', false, detailLocation);
  }, [detailItem?.id, language]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!liveResultItem) {
      setLiveCareGuide(null);
      setLiveCareGuideError(null);
      return;
    }
    setLiveCareGuide(null);
    void loadCareGuideForCatalogItem(liveResultItem, 'live', false);
  }, [liveResultItem?.id, language]); // eslint-disable-line react-hooks/exhaustive-deps

  const runLiveWebSearch = useCallback(
    async (explicitQuery?: string) => {
      const q = (explicitQuery ?? searchQuery).trim();
      if (q.length < 2) return;
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      lastAutoSearchedRef.current = `${language}:${q.toLowerCase()}`;
      setLiveResultNotice(null);
      setQuickAddedDueDate(null);
      setBatchError(null);
      try {
        const res = await onSearchCatalog(q, language);
        const friendlyResultName = getDisplayCommonName(
          res.item.commonName,
          res.item.scientificName,
          language,
        );
        const normalizedItem = { ...res.item, commonName: friendlyResultName };
        setLiveResultItem(normalizedItem);
        setEditableQuickName(friendlyResultName);
        setEditableQuickWaterDays(res.item.waterFrequencyDays || 7);
        const badgeLabel = res.item.sourceBadge;
        setLiveResultNotice(
          badgeLabel
            ? `${badgeLabel} · ${friendlyResultName}`
            : res.cached
            ? isHi
              ? `"${friendlyResultName}" के लिए कैश से तुरंत परिणाम।`
              : `Instant cache hit for "${friendlyResultName}" (${res.provider || 'cached'}).`
            : isHi
            ? `"${friendlyResultName}" के लिए लाइव Google सर्च परिणाम (भारतीय मौसम के अनुसार)।`
            : `Live Google Search results for "${friendlyResultName}" tailored to Indian climate.`,
        );
      } catch {
        setLiveResultItem(null);
      }
    },
    [isHi, language, onSearchCatalog, searchQuery],
  );

  // 400ms debounce when user types an unrecognized plant name (>= 3 chars)
  useEffect(() => {
    const q = searchQuery.trim();
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (q.length < 3 || filteredItems.length > 0 || detailItem) {
      return;
    }
    if (lastAutoSearchedRef.current === `${language}:${q.toLowerCase()}`) {
      return;
    }
    debounceTimerRef.current = window.setTimeout(() => {
      void runLiveWebSearch(q);
    }, 400);

    return () => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
      }
    };
  }, [searchQuery, filteredItems.length, detailItem, language, runLiveWebSearch]);

  const handleQuickAddSearchResult = async (item: PlantCatalogItem) => {
    setAddingQuickResult(true);
    setBatchError(null);
    try {
      const freq = Math.max(
        1,
        Math.round(
          Number(editableQuickWaterDays) ||
            Number(liveCareGuide?.watering?.frequencyDays) ||
            Number(item.waterFrequencyDays) ||
            7,
        ),
      );
      const finalName = editableQuickName.trim() || item.commonName;
      const nextDue = computeNextDueDateOnDone(freq, getLocalTodayYYYYMMDD());
      await onAddMultiplePlants([
        {
          catalogItem: { ...item, commonName: finalName, waterFrequencyDays: freq },
          nickname: finalName,
          confirmedLocation: defaultLocationForLight(item.lightNeeds),
          indoorOutdoor: liveCareGuide?.indoorOutdoor || item.indoorOutdoor,
          taskType: 'Water plant',
          careGuide: liveCareGuide || undefined,
        },
      ]);
      setQuickAddedDueDate(nextDue);
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : 'Unable to save searched plant to Supabase.');
    } finally {
      setAddingQuickResult(false);
    }
  };

  const handleAddSingleFromDetail = async () => {
    if (!detailItem) return;
    setDetailAdding(true);
    setBatchError(null);
    try {
      const effectiveLocation =
        detailLocation === '__custom__'
          ? detailCustomLocation.trim() || 'Living Room Window'
          : detailLocation;
      const ids = await onAddMultiplePlants([
        {
          catalogItem: detailItem,
          nickname: detailNickname.trim(),
          confirmedLocation: effectiveLocation,
          indoorOutdoor: detailCareGuide?.indoorOutdoor || detailItem.indoorOutdoor,
          careGuide: detailCareGuide || undefined,
        },
      ]);
      onDone(ids);
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : 'Unable to add plant right now.');
    } finally {
      setDetailAdding(false);
    }
  };

  const handleAddDetailToBatch = () => {
    if (!detailItem) return;
    const effectiveLocation =
      detailLocation === '__custom__'
        ? detailCustomLocation.trim() || 'Living Room Window'
        : detailLocation;
    setSelectedDrafts((prev) => ({
      ...prev,
      [detailItem.id]: {
        catalogItem: detailItem,
        nickname: detailNickname.trim(),
        confirmedLocation: effectiveLocation,
        indoorOutdoor: detailCareGuide?.indoorOutdoor || detailItem.indoorOutdoor,
        careGuide: detailCareGuide || undefined,
      },
    }));
    setDetailItem(null);
  };

  const handleSubmitBatch = async () => {
    if (draftList.length === 0) return;
    setSubmittingBatch(true);
    setBatchError(null);
    try {
      const ids = await onAddMultiplePlants(draftList);
      setSelectedDrafts({});
      onDone(ids);
    } catch (err) {
      setBatchError(err instanceof Error ? err.message : 'Failed to save selected plants.');
    } finally {
      setSubmittingBatch(false);
    }
  };

  // ---------------------------------------------------------------------------
  // Plant Detail Sub-View
  // ---------------------------------------------------------------------------
  if (detailItem) {
    const resolvedLocation =
      detailLocation === '__custom__'
        ? detailCustomLocation.trim() || 'Custom spot'
        : detailLocation;
    const lightFit = evaluateLocationLightFit(
      resolvedLocation,
      detailItem.lightNeeds,
      detailItem.commonName,
    );

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setDetailItem(null)}
            className="inline-flex items-center gap-2 text-sm font-semibold text-[#1F4E3D] dark:text-[#9BB39E] hover:underline min-h-[44px]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{isHi ? 'कैटलॉग पर वापस जाएँ' : 'Back to Plant Catalog'}</span>
          </button>

          <span className="text-xs font-medium text-[#526057] dark:text-[#B9C5BD]">
            {detailItem.source === 'live_search'
              ? isHi
                ? 'लाइव वेब खोज परिणाम'
                : `Live Web Search · ${detailItem.searchProvider || 'verified'}`
              : isHi
              ? 'सत्यापित पौधा कैटलॉग'
              : 'Verified Botanical Catalog'}
          </span>
        </div>

        {liveResultNotice && (
          <div className="rounded-xl border border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#223028] px-4 py-3 text-xs font-medium text-[#1F4E3D] dark:text-[#D9E5DC]">
            {liveResultNotice}
          </div>
        )}

        {batchError && (
          <div className="rounded-xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] px-4 py-3 text-xs font-medium text-[#C26A4A]">
            {batchError}
          </div>
        )}

        {/* Hero Identity Card */}
        <section className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-7 grid md:grid-cols-12 gap-6 items-start">
          <div className="md:col-span-4 space-y-1.5">
            <div className="rounded-2xl overflow-hidden bg-[#EBF0EA] dark:bg-[#223028] border border-[#E4DDD0] dark:border-[#2A3830]">
              <PlantImage
                commonName={detailItem.commonName}
                scientificName={detailItem.scientificName}
                catalogImageUrl={detailItem.imageUrl}
                category={detailItem.category}
                alt={getDisplayCommonName(detailItem.commonName, detailItem.scientificName, language)}
                lazy={false}
                aspectClassName="aspect-[4/3]"
                className="w-full"
                onResolvedImage={(res) =>
                  setDetailItem((prev) =>
                    prev && prev.id === detailItem.id
                      ? {
                          ...prev,
                          imageUrl: res.imageUrl,
                          imageAuthor: res.author || prev.imageAuthor,
                          imageLicense: res.license || prev.imageLicense,
                          imageAttribution: res.attribution || prev.imageAttribution,
                          imageAttributionUrl: res.attributionUrl || prev.imageAttributionUrl,
                        }
                      : prev,
                  )
                }
              />
            </div>
            {(detailItem.imageAttribution || detailItem.imageAuthor || detailItem.imageLicense) && (
              <p
                data-testid="catalog-photo-attribution"
                className="text-[11px] leading-snug text-[#526057] dark:text-[#9BB39E] px-0.5 break-words"
              >
                {(() => {
                  const text =
                    detailItem.imageAttribution ||
                    [
                      detailItem.imageAuthor ? `Photo: ${detailItem.imageAuthor}` : '',
                      detailItem.imageLicense,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                  return detailItem.imageAttributionUrl ? (
                    <a
                      href={detailItem.imageAttributionUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:underline inline-flex items-center gap-1"
                    >
                      <span>{text}</span>
                      <ExternalLink className="w-2.5 h-2.5 shrink-0 inline" />
                    </a>
                  ) : (
                    text
                  );
                })()}
              </p>
            )}
          </div>

          <div className="md:col-span-8 space-y-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-[#1F4E3D] dark:text-[#9BB39E]">
                {getPlantTypeCategoryLabel(inferPlantTypeCategory(detailItem), language)} · {detailItem.indoorOutdoor} · {detailItem.difficulty} care
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {getDisplayCommonName(detailItem.commonName, detailItem.scientificName, language)}
              </h1>
              <ScientificDetailsToggle
                commonName={getDisplayCommonName(detailItem.commonName, detailItem.scientificName, language)}
                scientificName={detailItem.scientificName}
                family={detailItem.family}
                language={language}
              />
            </div>

            <p className="text-sm text-[#1D2923] dark:text-[#E5EBE7] leading-relaxed">
              {detailItem.careSummary}
            </p>
            <ExplainSimplyButton
              language={language}
              topic={`Explain care for ${getDisplayCommonName(detailItem.commonName, detailItem.scientificName, language)}`}
              context={`Light: ${detailItem.lightDescription}, Water every ${detailItem.waterFrequencyDays} days, Soil: ${detailItem.soilType}`}
              fallbackCareText={`${detailItem.careSummary} Light: ${detailItem.lightDescription}. Water every ${detailItem.waterFrequencyDays} days. Soil: ${detailItem.soilType || 'Well-draining mix'}.`}
            />

            {/* Quick Care Requirement Grid */}
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-1">
              <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3">
                <p className="text-[#526057] dark:text-[#9BB39E] flex items-center gap-1.5">
                  <Sun className="w-3.5 h-3.5" /> Sunlight
                </p>
                <p className="mt-1 font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  {LIGHT_LEVEL_LABELS[detailItem.lightNeeds]}
                </p>
                <p className="mt-0.5 text-[11px] text-[#526057] dark:text-[#B9C5BD]">
                  {detailItem.lightDescription}
                </p>
              </div>

              <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3">
                <p className="text-[#526057] dark:text-[#9BB39E] flex items-center gap-1.5">
                  <Droplets className="w-3.5 h-3.5" /> Watering
                </p>
                <p className="mt-1 font-mono-tabular text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  Every {detailItem.waterFrequencyDays} days
                </p>
                <p className="mt-0.5 text-[11px] text-[#526057] dark:text-[#B9C5BD]">
                  {detailItem.wateringGuidance || 'Check top 2–3 cm before watering'}
                </p>
              </div>

              <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3">
                <p className="text-[#526057] dark:text-[#9BB39E]">Humidity & Temp</p>
                <p className="mt-1 font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  {detailItem.humidity}
                </p>
                <p className="mt-0.5 font-mono-tabular text-[11px] text-[#526057] dark:text-[#B9C5BD]">
                  {detailItem.temperatureRange}
                </p>
              </div>

              <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3">
                <p className="text-[#526057] dark:text-[#9BB39E]">Feeding & Pruning</p>
                <p className="mt-1 font-mono-tabular font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                  Feed every {detailItem.fertilizingIntervalDays}d
                </p>
                <p className="mt-0.5 font-mono-tabular text-[11px] text-[#526057] dark:text-[#B9C5BD]">
                  Prune every {detailItem.pruningIntervalDays}d
                </p>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3">
                <span className="font-semibold text-[#1D2923] dark:text-[#F3EFE6]">Soil & Potting: </span>
                <span className="text-[#526057] dark:text-[#B9C5BD]">
                  {detailCareGuide?.soilMix || detailItem.soilType || 'Well-draining organic mix'}
                </span>
              </div>
              <div
                className={`rounded-xl border p-3 ${
                  detailItem.petSafe
                    ? 'border-[#1F4E3D]/30 bg-[#EBF0EA]/60 dark:bg-[#1E2E24]/60 text-[#1F4E3D] dark:text-[#D9E5DC]'
                    : 'border-[#C26A4A]/35 bg-[#FDF2EE] dark:bg-[#3A211A] text-[#9A3412] dark:text-[#FCA5A5]'
                }`}
              >
                <span className="font-semibold">{detailItem.petSafe ? 'Pet-Safe: ' : 'Pet Caution: '}</span>
                <span>{detailItem.toxicityToPets}</span>
              </div>
            </div>
          </div>
        </section>

        {/* Auto-Filled Complete AI Care Guide */}
        <AiCareGuideCard
          guide={detailCareGuide}
          loading={detailCareGuideBusy}
          error={detailCareGuideError}
          language={language}
          onRefresh={() =>
            void loadCareGuideForCatalogItem(detailItem, 'detail', true, resolvedLocation)
          }
        />

        {/* Location in My Home Selector + Light-Level Hint */}
        <section className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-7 space-y-5">
          <div>
            <h2 className="font-display text-xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              Place in Your Home & Add to Routine
            </h2>
            <p className="text-xs text-[#526057] dark:text-[#B9C5BD] mt-0.5">
              Pick the room or window where this plant will live to check its typical light compatibility.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-1.5">
                Location in my home
              </label>
              <div className="relative">
                <MapPin className="w-4 h-4 text-[#526057] absolute left-3.5 top-3.5 pointer-events-none" />
                <select
                  value={detailLocation}
                  onChange={(e) => setDetailLocation(e.target.value)}
                  className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] pl-10 pr-3.5 py-2.5 text-sm min-h-[46px]"
                >
                  {HOME_LOCATION_PRESETS.map((preset) => (
                    <option key={preset.name} value={preset.name}>
                      {preset.name} ({preset.lightLabel})
                    </option>
                  ))}
                  <option value="__custom__">Other custom room or spot...</option>
                </select>
              </div>
              {detailLocation === '__custom__' && (
                <input
                  type="text"
                  value={detailCustomLocation}
                  onChange={(e) => setDetailCustomLocation(e.target.value)}
                  placeholder="e.g., East Kitchen Counter, Sunroom"
                  className="mt-2.5 w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm min-h-[44px]"
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] mb-1.5">
                Nickname (optional)
              </label>
              <input
                type="text"
                value={detailNickname}
                onChange={(e) => setDetailNickname(e.target.value)}
                placeholder={`e.g., ${detailItem.commonName} by the window`}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2.5 text-sm min-h-[46px]"
              />
            </div>
          </div>

          {/* Live Light-Level Compatibility Hint */}
          <div className={`rounded-2xl border p-4 text-xs sm:text-sm space-y-1 ${FIT_CLASSES[lightFit.fitStatus]}`}>
            <p className="font-semibold flex items-center gap-2">
              {lightFit.fitStatus === 'mismatch' ? (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              ) : (
                <Sun className="w-4 h-4 shrink-0" />
              )}
              <span>Room Light Estimate: {lightFit.roomLightLabel}</span>
            </p>
            <p className="leading-relaxed">{lightFit.hintText}</p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={handleAddDetailToBatch}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-4 py-2.5 text-xs font-semibold min-h-[46px] hover:bg-[#FAF8F3] dark:hover:bg-[#111714]"
            >
              <Plus className="w-4 h-4" />
              <span>Add to Multi-Select Batch</span>
            </button>

            <button
              type="button"
              disabled={detailAdding}
              onClick={() => void handleAddSingleFromDetail()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1F4E3D] px-6 py-2.5 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[46px] disabled:opacity-60"
            >
              {detailAdding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              <span>
                {detailAdding
                  ? isHi
                    ? 'पौधा जोड़ा जा रहा है...'
                    : 'Adding Plant...'
                  : isHi
                  ? 'मेरे पौधों में जोड़ें'
                  : 'Add to My Plants'}
              </span>
            </button>
          </div>
        </section>

        {/* Verified Botanical Sources (Shown for Live Web Search & Researched Entries) */}
        {detailItem.researchSources && detailItem.researchSources.length > 0 && (
          <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-6 space-y-3">
            <div className="flex items-center gap-2 text-[#1F4E3D] dark:text-[#9BB39E]">
              <BookOpen className="w-4 h-4" />
              <h3 className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Botanical Care Sources ({detailItem.researchSources.length})
              </h3>
            </div>
            <div className="divide-y divide-[#E4DDD0] dark:divide-[#2A3830]">
              {detailItem.researchSources.map((src, idx) => (
                <div key={`${src.url}-${idx}`} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#1D2923] dark:text-[#F3EFE6] truncate">{src.title}</p>
                    <p className="text-[#526057] dark:text-[#9BB39E] truncate">{src.publisher}</p>
                  </div>
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-[#1F4E3D] dark:text-[#9BB39E] hover:underline shrink-0 min-h-[36px]"
                  >
                    <span>Open Source</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Searchable & Filterable Catalog Grid + Multi-Select Batch Tray
  // ---------------------------------------------------------------------------
  const visibleItems = filteredItems.slice(0, visibleCount);
  const canLiveSearch = searchQuery.trim().length >= 2;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1F4E3D] dark:text-[#9BB39E] hover:underline min-h-[36px]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{isHi ? 'मेरे पौधों पर वापस जाएँ' : 'Back to My Plants'}</span>
          </button>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {isHi ? 'कैटलॉग और लाइव खोज से पौधे जोड़ें' : 'Add Plants from Catalog'}
          </h1>
          <p className="text-xs sm:text-sm text-[#526057] dark:text-[#B9C5BD]">
            {isHi ? (
              <>
                <span className="font-mono-tabular font-semibold">{catalogItems.length}</span> पौधों में से चुनें या किसी भी पौधे का नाम लाइव वेब पर खोजें।
              </>
            ) : (
              <>
                Browse <span className="font-mono-tabular font-semibold">{catalogItems.length}</span> houseplants & garden species, select multiple at once, or search the live web for rare cultivars.
              </>
            )}
          </p>
        </div>
      </div>

      {/* Multi-Select Batch Assignment Panel */}
      {draftList.length > 0 && (
        <section className="rounded-3xl border-2 border-[#1F4E3D] dark:border-[#9BB39E] bg-white dark:bg-[#1A231E] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                Selected Plants ({draftList.length})
              </h2>
              <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
                Assign each plant an optional nickname and its room/location in your home.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedDrafts({})}
                className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-3 py-2 text-xs font-semibold text-[#526057] dark:text-[#B9C5BD] min-h-[42px]"
              >
                Clear All
              </button>
              <button
                type="button"
                disabled={submittingBatch}
                onClick={() => void handleSubmitBatch()}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-5 py-2.5 text-xs sm:text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[44px] disabled:opacity-60"
              >
                {submittingBatch ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>
                  {submittingBatch
                    ? 'Saving Plants...'
                    : `Add ${draftList.length} Plant${draftList.length === 1 ? '' : 's'} to My Collection`}
                </span>
              </button>
            </div>
          </div>

          {batchError && (
            <div className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] p-3 text-xs text-[#C26A4A]">
              {batchError}
            </div>
          )}

          <div className="divide-y divide-[#E4DDD0] dark:divide-[#2A3830] max-h-80 overflow-y-auto pr-1">
            {draftList.map((draft) => {
              const fit = evaluateLocationLightFit(
                draft.confirmedLocation,
                draft.catalogItem.lightNeeds,
                draft.nickname.trim() || draft.catalogItem.commonName,
              );
              const isPreset = HOME_LOCATION_PRESETS.some(
                (p) => p.name === draft.confirmedLocation,
              );
              return (
                <div key={draft.catalogItem.id} className="py-3 space-y-2">
                  <div className="grid sm:grid-cols-12 gap-2.5 items-center">
                    <div className="sm:col-span-4 min-w-0">
                      <p className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] truncate">
                        {getDisplayCommonName(
                          draft.catalogItem.commonName,
                          draft.catalogItem.scientificName,
                          language,
                        )}
                      </p>
                      <p className="text-[11px] text-[#526057] dark:text-[#9BB39E] truncate">
                        {getPlantTypeCategoryLabel(inferPlantTypeCategory(draft.catalogItem), language)} ·{' '}
                        {LIGHT_LEVEL_LABELS[draft.catalogItem.lightNeeds]}
                      </p>
                    </div>

                    <div className="sm:col-span-3">
                      <input
                        type="text"
                        aria-label={`Nickname for ${draft.catalogItem.commonName}`}
                        value={draft.nickname}
                        onChange={(e) =>
                          updateDraft(draft.catalogItem.id, { nickname: e.target.value })
                        }
                        placeholder="Nickname (optional)"
                        className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-xs min-h-[40px]"
                      />
                    </div>

                    <div className="sm:col-span-4">
                      <select
                        aria-label={`Room or location for ${draft.catalogItem.commonName}`}
                        value={isPreset ? draft.confirmedLocation : '__custom__'}
                        onChange={(e) => {
                          const val = e.target.value;
                          updateDraft(draft.catalogItem.id, {
                            confirmedLocation: val === '__custom__' ? '' : val,
                          });
                        }}
                        className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-xs min-h-[40px]"
                      >
                        {HOME_LOCATION_PRESETS.map((preset) => (
                          <option key={preset.name} value={preset.name}>
                            {preset.name} ({preset.lightLabel})
                          </option>
                        ))}
                        <option value="__custom__">Custom room...</option>
                      </select>
                      {!isPreset && (
                        <input
                          type="text"
                          value={draft.confirmedLocation}
                          onChange={(e) =>
                            updateDraft(draft.catalogItem.id, {
                              confirmedLocation: e.target.value,
                            })
                          }
                          placeholder="Type room/window name..."
                          className="mt-1.5 w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-1.5 text-xs min-h-[36px]"
                        />
                      )}
                    </div>

                    <div className="sm:col-span-1 flex justify-end">
                      <button
                        type="button"
                        aria-label={`Remove ${draft.catalogItem.commonName}`}
                        onClick={() => toggleSelectItem(draft.catalogItem)}
                        className="p-2 text-[#C26A4A] hover:bg-[#FDF2EE] dark:hover:bg-[#3A211A] rounded-xl min-h-[40px]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD]">
                    {fit.hintText}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Search & Multi-Facet Filter Bar */}
      <section className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-5 space-y-4">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (canLiveSearch && !liveSearchBusy) {
              void runLiveWebSearch();
            }
          }}
          className="flex flex-col sm:flex-row gap-3"
        >
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#6B7A71] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setVisibleCount(24);
                setQuickAddedDueDate(null);
                if (!e.target.value.trim()) {
                  setLiveResultItem(null);
                  setLiveResultNotice(null);
                }
                onClearSearchError();
              }}
              placeholder={
                isHi
                  ? 'किसी भी पौधे का नाम खोजें (जैसे तुलसी, मॉन्स्टेरा, करी पत्ता)...'
                  : 'Search any plant name (e.g., Tulsi, Monstera, Curry Leaf)...'
              }
              className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] pl-10 pr-4 py-2.5 text-sm min-h-[46px]"
            />
          </div>

          <button
            type="submit"
            disabled={!canLiveSearch || liveSearchBusy}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1F4E3D] px-5 py-2.5 text-xs sm:text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[46px] whitespace-nowrap disabled:opacity-50"
          >
            {liveSearchBusy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Globe className="w-4 h-4" />
            )}
            <span>{liveSearchBusy ? (isHi ? 'खोज जारी है...' : 'Searching...') : isHi ? 'खोजें' : 'Search'}</span>
          </button>
        </form>

        {/* Plant-Type Category Filter Strip */}
        <div className="space-y-2">
          <span className="block text-[11px] font-semibold text-[#526057] dark:text-[#B9C5BD]">
            {isHi ? 'पौधे का प्रकार (श्रेणी)' : 'Plant Type Category'}
          </span>
          <div
            className="flex flex-nowrap sm:flex-wrap gap-2 overflow-x-auto no-scrollbar pb-1"
            role="group"
            aria-label={isHi ? 'पौधे की श्रेणी चुनें' : 'Filter by plant type'}
          >
            {PLANT_TYPE_CATEGORIES.map((cat) => {
              const active = categoryFilter === cat.id;
              const count = categoryCounts[cat.id];
              return (
                <button
                  key={cat.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setCategoryFilter(cat.id);
                    setVisibleCount(24);
                  }}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap min-h-[44px] sm:min-h-[40px] ${
                    active
                      ? 'border-[#1F4E3D] bg-[#1F4E3D] text-[#FAF8F3]'
                      : 'border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] text-[#1D2923] dark:text-[#F3EFE6] hover:border-[#1F4E3D]'
                  }`}
                >
                  <span>{isHi ? cat.labelHi : cat.labelEn}</span>
                  <span
                    className={`font-mono-tabular text-[11px] ${
                      active ? 'text-[#FAF8F3]/85' : 'text-[#526057] dark:text-[#9BB39E]'
                    }`}
                  >
                    ({count})
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tailored Category Care Guidance */}
        <div className="rounded-2xl border border-[#1F4E3D]/25 bg-[#EBF0EA]/70 dark:bg-[#1E2E24]/70 p-3.5 sm:p-4 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {activeCategoryTips.title}
              </h2>
              <p className="text-xs text-[#2B4334] dark:text-[#B9C5BD]">
                {activeCategoryTips.subtitle}
              </p>
            </div>
            {categoryFilter !== 'all' && (
              <span className="text-[11px] font-semibold uppercase tracking-wide text-[#1F4E3D] dark:text-[#9BB39E]">
                {getPlantTypeCategoryLabel(categoryFilter, language)}
              </span>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            <div className="rounded-xl bg-white/85 dark:bg-[#111714]/80 p-3 border border-[#E4DDD0]/70 dark:border-[#2A3830]">
              <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                {isHi ? 'धूप के घंटे' : 'Sun Hours'}
              </p>
              <p className="mt-1 text-[#1D2923] dark:text-[#E5EBE7] leading-relaxed">
                {activeCategoryTips.sunlightTip}
              </p>
            </div>
            <div className="rounded-xl bg-white/85 dark:bg-[#111714]/80 p-3 border border-[#E4DDD0]/70 dark:border-[#2A3830]">
              <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                {isHi ? 'पानी का तरीका' : 'Watering Habit'}
              </p>
              <p className="mt-1 text-[#1D2923] dark:text-[#E5EBE7] leading-relaxed">
                {activeCategoryTips.wateringTip}
              </p>
            </div>
            <div className="rounded-xl bg-white/85 dark:bg-[#111714]/80 p-3 border border-[#E4DDD0]/70 dark:border-[#2A3830]">
              <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                {categoryFilter === 'fruits' || categoryFilter === 'vegetables'
                  ? isHi
                    ? 'फसल / फल व तुड़ाई'
                    : 'Fruiting & Harvest'
                  : categoryFilter === 'flowers'
                  ? isHi
                    ? 'फूल व कलियाँ'
                    : 'Flowering & Buds'
                  : isHi
                  ? 'बढ़त व देखभाल'
                  : 'Growth & Care'}
              </p>
              <p className="mt-1 text-[#1D2923] dark:text-[#E5EBE7] leading-relaxed">
                {activeCategoryTips.harvestOrBloomTip}
              </p>
            </div>
            <div className="rounded-xl bg-white/85 dark:bg-[#111714]/80 p-3 border border-[#E4DDD0]/70 dark:border-[#2A3830]">
              <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E]">
                {isHi ? 'मिट्टी और गमला' : 'Soil & Pot'}
              </p>
              <p className="mt-1 text-[#1D2923] dark:text-[#E5EBE7] leading-relaxed">
                {activeCategoryTips.soilTip}
              </p>
            </div>
          </div>
        </div>

        {/* Mobile Compact Filters Trigger (opens bottom sheet) */}
        {(() => {
          const activeExtraFilters =
            (lightFilter !== 'all' ? 1 : 0) +
            (difficultyFilter !== 'all' ? 1 : 0) +
            (placementFilter !== 'all' ? 1 : 0) +
            (petSafeOnly ? 1 : 0);

          return (
            <div className="flex sm:hidden items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setFiltersSheetOpen(true)}
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold min-h-[44px] transition-colors ${
                  activeExtraFilters > 0
                    ? 'border-[#1F4E3D] bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC]'
                    : 'border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] text-[#1D2923] dark:text-[#F3EFE6]'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4 shrink-0" />
                <span>
                  {isHi ? 'फ़िल्टर' : 'Filters'}
                  {activeExtraFilters > 0 ? ` (${activeExtraFilters})` : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setPetSafeOnly((v) => !v);
                  setVisibleCount(24);
                }}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold min-h-[44px] transition-colors ${
                  petSafeOnly
                    ? 'border-[#1F4E3D] bg-[#1F4E3D] text-[#FAF8F3]'
                    : 'border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] text-[#526057] dark:text-[#B9C5BD]'
                }`}
              >
                {petSafeOnly && <Check className="w-3.5 h-3.5" />}
                <span>{isHi ? 'पालतू-सुरक्षित' : 'Pet-Safe'}</span>
              </button>
            </div>
          );
        })()}

        {/* Desktop / Tablet Inline Filters */}
        <div className="hidden sm:grid sm:grid-cols-2 md:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-[#526057] dark:text-[#B9C5BD] mb-1">
              Light Needs
            </label>
            <select
              value={lightFilter}
              onChange={(e) => {
                setLightFilter(e.target.value as 'all' | LightNeedLevel);
                setVisibleCount(24);
              }}
              className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-xs min-h-[42px]"
            >
              <option value="all">All Light Levels</option>
              <option value="bright_direct">Bright Direct Sun</option>
              <option value="bright_indirect">Bright Indirect Light</option>
              <option value="medium">Medium Light</option>
              <option value="low">Low Light Tolerant</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[#526057] dark:text-[#B9C5BD] mb-1">
              Difficulty
            </label>
            <select
              value={difficultyFilter}
              onChange={(e) => {
                setDifficultyFilter(e.target.value as 'all' | PlantDifficulty);
                setVisibleCount(24);
              }}
              className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-xs min-h-[42px]"
            >
              <option value="all">All Difficulties</option>
              <option value="easy">Easy / Beginner</option>
              <option value="moderate">Moderate</option>
              <option value="expert">Expert</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-[#526057] dark:text-[#B9C5BD] mb-1">
              Placement
            </label>
            <select
              value={placementFilter}
              onChange={(e) => {
                setPlacementFilter(
                  e.target.value as 'all' | 'indoor' | 'outdoor' | 'both',
                );
                setVisibleCount(24);
              }}
              className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-xs min-h-[42px]"
            >
              <option value="all">Indoor & Outdoor</option>
              <option value="indoor">Indoor Only</option>
              <option value="outdoor">Outdoor Only</option>
              <option value="both">Indoor or Outdoor</option>
            </select>
          </div>

          <div className="flex items-end">
            <button
              type="button"
              onClick={() => {
                setPetSafeOnly((v) => !v);
                setVisibleCount(24);
              }}
              className={`w-full rounded-xl border px-3 py-2 text-xs font-semibold min-h-[42px] transition-colors flex items-center justify-center gap-2 ${
                petSafeOnly
                  ? 'border-[#1F4E3D] bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC]'
                  : 'border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] text-[#526057] dark:text-[#B9C5BD]'
              }`}
            >
              {petSafeOnly && <Check className="w-3.5 h-3.5" />}
              <span>Pet-Safe Only</span>
            </button>
          </div>
        </div>

        {/* Mobile Filters Bottom Sheet */}
        <MobileBottomSheet
          open={filtersSheetOpen}
          onClose={() => setFiltersSheetOpen(false)}
          title={isHi ? 'कैटलॉग फ़िल्टर' : 'Filter Plants'}
          footer={
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setLightFilter('all');
                  setDifficultyFilter('all');
                  setPlacementFilter('all');
                  setPetSafeOnly(false);
                  setVisibleCount(24);
                }}
                className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-4 py-2.5 text-xs font-semibold text-[#526057] dark:text-[#B9C5BD] min-h-[44px]"
              >
                {isHi ? 'रीसेट करें' : 'Reset'}
              </button>
              <button
                type="button"
                onClick={() => setFiltersSheetOpen(false)}
                className="rounded-xl bg-[#1F4E3D] px-4 py-2.5 text-xs font-semibold text-[#FAF8F3] min-h-[44px]"
              >
                {isHi
                  ? `${filteredItems.length} पौधे देखें`
                  : `Show ${filteredItems.length} plants`}
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#526057] dark:text-[#B9C5BD] mb-1.5">
                {isHi ? 'धूप / रोशनी की ज़रूरत' : 'Light Needs'}
              </label>
              <select
                value={lightFilter}
                onChange={(e) => {
                  setLightFilter(e.target.value as 'all' | LightNeedLevel);
                  setVisibleCount(24);
                }}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#111714] px-3.5 py-2.5 text-sm min-h-[46px]"
              >
                <option value="all">{isHi ? 'सभी रोशनी स्तर' : 'All Light Levels'}</option>
                <option value="bright_direct">{isHi ? 'तेज़ सीधी धूप' : 'Bright Direct Sun'}</option>
                <option value="bright_indirect">{isHi ? 'तेज़ छनी हुई रोशनी' : 'Bright Indirect Light'}</option>
                <option value="medium">{isHi ? 'मध्यम रोशनी' : 'Medium Light'}</option>
                <option value="low">{isHi ? 'कम रोशनी में चलने वाला' : 'Low Light Tolerant'}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#526057] dark:text-[#B9C5BD] mb-1.5">
                {isHi ? 'देखभाल स्तर' : 'Difficulty'}
              </label>
              <select
                value={difficultyFilter}
                onChange={(e) => {
                  setDifficultyFilter(e.target.value as 'all' | PlantDifficulty);
                  setVisibleCount(24);
                }}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#111714] px-3.5 py-2.5 text-sm min-h-[46px]"
              >
                <option value="all">{isHi ? 'सभी स्तर' : 'All Difficulties'}</option>
                <option value="easy">{isHi ? 'आसान / शुरुआती' : 'Easy / Beginner'}</option>
                <option value="moderate">{isHi ? 'मध्यम' : 'Moderate'}</option>
                <option value="expert">{isHi ? 'अनुभवी' : 'Expert'}</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#526057] dark:text-[#B9C5BD] mb-1.5">
                {isHi ? 'रखने की जगह' : 'Placement'}
              </label>
              <select
                value={placementFilter}
                onChange={(e) => {
                  setPlacementFilter(
                    e.target.value as 'all' | 'indoor' | 'outdoor' | 'both',
                  );
                  setVisibleCount(24);
                }}
                className="w-full rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#111714] px-3.5 py-2.5 text-sm min-h-[46px]"
              >
                <option value="all">{isHi ? 'घर के अंदर और बाहर' : 'Indoor & Outdoor'}</option>
                <option value="indoor">{isHi ? 'केवल अंदर (Indoor)' : 'Indoor Only'}</option>
                <option value="outdoor">{isHi ? 'केवल बाहर (Outdoor)' : 'Outdoor Only'}</option>
                <option value="both">{isHi ? 'अंदर या बाहर दोनों' : 'Indoor or Outdoor'}</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => {
                setPetSafeOnly((v) => !v);
                setVisibleCount(24);
              }}
              className={`w-full rounded-xl border px-4 py-3 text-sm font-semibold min-h-[48px] transition-colors flex items-center justify-between ${
                petSafeOnly
                  ? 'border-[#1F4E3D] bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC]'
                  : 'border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#111714] text-[#1D2923] dark:text-[#F3EFE6]'
              }`}
            >
              <span>{isHi ? 'केवल पालतू-सुरक्षित पौधे (Pet-Safe)' : 'Pet-Safe Plants Only'}</span>
              {petSafeOnly && <Check className="w-4 h-4 shrink-0" />}
            </button>
          </div>
        </MobileBottomSheet>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#526057] dark:text-[#B9C5BD]">
          <span>
            Showing{' '}
            <span className="font-mono-tabular font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {filteredItems.length}
            </span>{' '}
            matching species
          </span>
          {(searchQuery || categoryFilter !== 'all' || lightFilter !== 'all' || difficultyFilter !== 'all' || petSafeOnly || placementFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setCategoryFilter('all');
                setLightFilter('all');
                setDifficultyFilter('all');
                setPetSafeOnly(false);
                setPlacementFilter('all');
                setVisibleCount(24);
                onClearSearchError();
              }}
              className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E] hover:underline min-h-[36px]"
            >
              Reset all filters
            </button>
          )}
        </div>
      </section>

      {/* Sleek Skeleton Loader for Live Search */}
      {liveSearchBusy && (
        <section
          aria-busy="true"
          aria-label="Searching botanical care data"
          className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-5 sm:p-6 space-y-4 animate-pulse"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-2 flex-1">
              <div className="h-3 w-36 rounded bg-[#E4DDD0] dark:bg-[#2A3830]" />
              <div className="h-6 w-56 rounded bg-[#E4DDD0] dark:bg-[#2A3830]" />
              <div className="h-3 w-40 rounded bg-[#E4DDD0] dark:bg-[#2A3830]" />
            </div>
            <div className="h-10 w-36 rounded-xl bg-[#E4DDD0] dark:bg-[#2A3830]" />
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div className="h-16 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830]" />
            <div className="h-16 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830]" />
            <div className="h-16 rounded-xl bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830]" />
          </div>
          <div className="h-4 w-3/4 rounded bg-[#E4DDD0] dark:bg-[#2A3830]" />
        </section>
      )}

      {/* Live Google Search Result Card with One-Tap Add to My Plants */}
      {!liveSearchBusy && liveResultItem && (
        <section className="rounded-3xl border-2 border-[#1F4E3D]/40 bg-white dark:bg-[#1A231E] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-4 min-w-0 flex-1">
              <PlantImage
                commonName={liveResultItem.commonName}
                scientificName={liveResultItem.scientificName}
                catalogImageUrl={liveResultItem.imageUrl}
                category={liveResultItem.category}
                alt={getDisplayCommonName(liveResultItem.commonName, liveResultItem.scientificName, language)}
                lazy={false}
                aspectClassName="aspect-square"
                className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl shrink-0"
                onResolvedImage={(res) =>
                  setLiveResultItem((prev) =>
                    prev && prev.id === liveResultItem.id
                      ? {
                          ...prev,
                          imageUrl: res.imageUrl,
                          imageAuthor: res.author || prev.imageAuthor,
                          imageLicense: res.license || prev.imageLicense,
                          imageAttribution: res.attribution || prev.imageAttribution,
                          imageAttributionUrl: res.attributionUrl || prev.imageAttributionUrl,
                        }
                      : prev,
                  )
                }
              />
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                      liveResultItem.dataSourceTier === 'estimated_defaults'
                        ? 'border-[#D97706]/40 bg-[#FEF8ED] dark:bg-[#2C2415] text-[#92400E] dark:text-[#FCD34D]'
                        : liveResultItem.dataSourceTier === 'general_knowledge'
                        ? 'border-[#8B4D35]/40 bg-[#FDF2EE] dark:bg-[#3A211A] text-[#8B4D35] dark:text-[#E5B8A5]'
                        : 'border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC]'
                    }`}
                  >
                    <Globe className="w-3 h-3" />
                    <span>{liveResultItem.sourceBadge || liveResultNotice || 'Live Botanical Search'}</span>
                  </span>
                </div>
                <div className="pt-1 flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    aria-label="Editable plant name"
                    value={editableQuickName}
                    onChange={(e) => setEditableQuickName(e.target.value)}
                    className="min-w-0 w-full sm:w-auto font-display text-xl sm:text-2xl font-semibold text-[#1D2923] dark:text-[#F3EFE6] bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830] rounded-xl px-3 py-1.5 min-h-[44px]"
                  />
                  <label className="text-xs text-[#526057] dark:text-[#B9C5BD] inline-flex items-center gap-1.5">
                    <span>{isHi ? 'हर (दिन):' : 'Water days:'}</span>
                    <input
                      type="number"
                      min={1}
                      max={90}
                      value={editableQuickWaterDays}
                      onChange={(e) => setEditableQuickWaterDays(Math.max(1, Number(e.target.value) || 7))}
                      className="w-16 font-mono-tabular text-xs font-semibold rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-2 py-1"
                    />
                  </label>
                </div>
                <ScientificDetailsToggle
                  compact
                  commonName={liveResultItem.commonName}
                  scientificName={liveResultItem.scientificName}
                  family={liveResultItem.family}
                  language={language}
                />
                {liveResultItem.upstreamError?.message && (
                  <p className="text-[11px] text-[#92400E] dark:text-[#FCD34D]">
                    {sanitizeClientErrorMessage(liveResultItem.upstreamError.message)}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openDetail(liveResultItem)}
                className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] px-3.5 py-2.5 text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] min-h-[44px]"
              >
                {isHi ? 'पूरी देखभाल गाइड' : 'Full Care Guide'}
              </button>
              <button
                type="button"
                disabled={addingQuickResult}
                onClick={() => void handleQuickAddSearchResult(liveResultItem)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-5 py-2.5 text-xs sm:text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[44px] disabled:opacity-60"
              >
                {addingQuickResult ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : quickAddedDueDate ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
                <span>
                  {addingQuickResult
                    ? isHi
                      ? 'सहेजा जा रहा है...'
                      : 'Saving...'
                    : quickAddedDueDate
                    ? isHi
                      ? 'मेरे पौधों में जुड़ गया'
                      : 'Added to My Plants'
                    : isHi
                    ? 'मेरे पौधों में जोड़ें'
                    : 'Add to My Plants'}
                </span>
              </button>
            </div>
          </div>

          {quickAddedDueDate && (
            <div className="rounded-xl border border-[#1F4E3D]/30 bg-[#EBF0EA] dark:bg-[#1E2E24] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#1F4E3D] dark:text-[#D9E5DC]">
              <span>
                {isHi ? (
                  <>
                    <strong>{liveResultItem.commonName}</strong> आपके पौधों में सहेजा गया (हर {liveResultItem.waterFrequencyDays} दिन पानी · अगली तारीख{' '}
                    <span className="font-mono-tabular font-semibold">{quickAddedDueDate}</span>).
                  </>
                ) : (
                  <>
                    Saved <strong>{liveResultItem.commonName}</strong> to your Supabase plants (Water plant every{' '}
                    {liveResultItem.waterFrequencyDays}d · Next due{' '}
                    <span className="font-mono-tabular font-semibold">{quickAddedDueDate}</span>).
                  </>
                )}
              </span>
              <button
                type="button"
                onClick={() => onDone()}
                className="font-semibold underline"
              >
                {isHi ? 'मेरे पौधे देखें' : 'View My Plants'}
              </button>
            </div>
          )}

          {batchError && (
            <div className="rounded-xl bg-[#FDF2EE] dark:bg-[#3A211A] p-3 text-xs text-[#C26A4A]">
              {batchError}
            </div>
          )}

          <div className="grid sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3">
              <p className="text-[#526057] dark:text-[#9BB39E] flex items-center gap-1.5">
                <Sun className="w-3.5 h-3.5" /> {isHi ? 'धूप / रोशनी' : 'Sunlight'}
              </p>
              <p className="mt-1 font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {liveResultItem.lightDescription}
              </p>
            </div>
            <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3">
              <p className="text-[#526057] dark:text-[#9BB39E] flex items-center gap-1.5">
                <Droplets className="w-3.5 h-3.5" /> {isHi ? 'पानी देने का अंतराल' : 'Watering Frequency'}
              </p>
              <p className="mt-1 font-mono-tabular font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                {isHi ? `हर ${liveResultItem.waterFrequencyDays} दिन` : `Every ${liveResultItem.waterFrequencyDays} days`}
              </p>
            </div>
            <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3">
              <p className="text-[#526057] dark:text-[#9BB39E]">{isHi ? 'मिट्टी और देखभाल टिप' : 'Soil & Care Tip'}</p>
              <p className="mt-1 text-[#1D2923] dark:text-[#F3EFE6]">
                {liveResultItem.soilType}
              </p>
            </div>
          </div>

          <p className="text-xs sm:text-sm text-[#1D2923] dark:text-[#E5EBE7] leading-relaxed">
            {liveResultItem.careSummary}
          </p>

          <div>
            <ExplainSimplyButton
              language={language}
              topic={`Explain care for ${getDisplayCommonName(liveResultItem.commonName, liveResultItem.scientificName, language)}`}
              context={`Light: ${liveResultItem.lightDescription}, Water every ${liveResultItem.waterFrequencyDays} days, Soil: ${liveResultItem.soilType}. ${liveResultItem.wateringGuidance || ''}`}
              fallbackCareText={`${liveResultItem.careSummary} Light: ${liveResultItem.lightDescription}. Water every ${liveResultItem.waterFrequencyDays} days. Soil: ${liveResultItem.soilType}.`}
            />
          </div>

          <AiCareGuideCard
            compact
            guide={liveCareGuide}
            loading={liveCareGuideBusy}
            error={liveCareGuideError}
            language={language}
            onRefresh={() => void loadCareGuideForCatalogItem(liveResultItem, 'live', true)}
          />

          {liveResultItem.researchSources && liveResultItem.researchSources.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#E4DDD0] dark:border-[#2A3830]">
              <span className="text-[11px] font-semibold text-[#526057] dark:text-[#9BB39E]">
                {isHi ? 'वेब स्रोत:' : 'Sources:'}
              </span>
              {liveResultItem.researchSources.slice(0, 4).map((src, idx) => (
                <a
                  key={`${src.url}-${idx}`}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-2.5 py-1 text-[11px] font-medium text-[#1F4E3D] dark:text-[#9BB39E] hover:underline"
                >
                  <span>{src.publisher || src.title}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Graceful Live Web Search Error Panel */}
      {liveSearchError && (
        <section className="rounded-2xl border border-[#C26A4A]/40 bg-[#FDF2EE] dark:bg-[#3A211A] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs sm:text-sm text-[#9A3412] dark:text-[#FCA5A5]">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
            <div>
              <p className="font-semibold">
                {liveSearchError.code === 'RATE_LIMITED'
                  ? 'Search Rate Limit Reached'
                  : liveSearchError.code === 'NO_RESULTS'
                  ? 'No Botanical Match Found'
                  : liveSearchError.code === 'PROVIDER_NOT_CONFIGURED'
                  ? 'Search Service Needs Configuration'
                  : 'Live Search Temporarily Unavailable'}
              </p>
              <p className="text-xs opacity-90 mt-0.5">
                {sanitizeClientErrorMessage(liveSearchError.message)}
              </p>
            </div>
          </div>
          {canLiveSearch && liveSearchError.code !== 'NO_RESULTS' && (
            <button
              type="button"
              disabled={liveSearchBusy}
              onClick={() => void runLiveWebSearch()}
              className="rounded-xl border border-[#C26A4A]/50 px-3.5 py-2 text-xs font-semibold text-[#9A3412] dark:text-[#FCA5A5] min-h-[40px]"
            >
              {isHi ? 'फिर से प्रयास करें' : 'Try again'}
            </button>
          )}
        </section>
      )}

      {/* Empty Catalog Match -> Dedicated Live Web Search CTA */}
      {filteredItems.length === 0 && !liveSearchBusy && !liveResultItem ? (
        <section className="rounded-3xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-8 sm:p-10 text-center space-y-4">
          <Sparkles className="w-8 h-8 mx-auto text-[#1F4E3D] dark:text-[#9BB39E]" />
          <div className="space-y-1 max-w-md mx-auto">
            <h2 className="font-display text-xl font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {canLiveSearch
                ? `"${searchQuery.trim()}" isn't in your local catalog yet`
                : 'No plants match your active filters'}
            </h2>
            <p className="text-xs sm:text-sm text-[#526057] dark:text-[#B9C5BD]">
              {canLiveSearch
                ? 'Click Search to look up live Indian-climate care, sunlight, watering frequency, and verified web sources.'
                : 'Try clearing one of the light, difficulty, or pet-safety filters above.'}
            </p>
          </div>

          {canLiveSearch && (
            <button
              type="button"
              disabled={liveSearchBusy}
              onClick={() => void runLiveWebSearch()}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1F4E3D] px-6 py-3 text-sm font-semibold text-[#FAF8F3] hover:bg-[#173B2E] min-h-[46px] disabled:opacity-60"
            >
              <Globe className="w-4 h-4" />
              <span>Search Live Web for &quot;{searchQuery.trim()}&quot;</span>
            </button>
          )}
        </section>
      ) : filteredItems.length === 0 ? null : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {visibleItems.map((item) => {
              const isSelected = Boolean(selectedDrafts[item.id]);
              const displayName = getDisplayCommonName(item.commonName, item.scientificName, language);
              const plantTypeLabel = getPlantTypeCategoryLabel(inferPlantTypeCategory(item), language);
              const tailoredTip = getCardTailoredCareTip(item, categoryFilter, language);
              const catalogCareBadge =
                item.difficulty === 'easy'
                  ? {
                      label: isHi ? 'आसान देखभाल' : 'Easy Care',
                      toneClass:
                        'bg-[#EDF5EF]/95 dark:bg-[#162920]/95 text-[#123524] dark:text-[#B9DFC4] border-[#1F4E3D]/30',
                    }
                  : item.difficulty === 'moderate'
                  ? {
                      label: isHi ? 'मध्यम देखभाल' : 'Moderate Care',
                      toneClass:
                        'bg-[#FEF8ED]/95 dark:bg-[#2F2813]/95 text-[#7C4D07] dark:text-[#FCD34D] border-[#D9B652]/55',
                    }
                  : {
                      label: isHi ? 'विशेषज्ञ देखभाल' : 'Expert Care',
                      toneClass:
                        'bg-[#FDF2EE]/95 dark:bg-[#3A211A]/95 text-[#9A3412] dark:text-[#FCA5A5] border-[#C26A4A]/45',
                    };
              return (
                <article
                  key={item.id}
                  className={`group/card plant-card-elevate relative rounded-2xl border bg-white dark:bg-[#1A231E] overflow-hidden flex flex-col justify-between ${
                    isSelected
                      ? 'border-[#1F4E3D] dark:border-[#9BB39E] ring-1 ring-[#1F4E3D] dark:ring-[#9BB39E]'
                      : 'border-[#E4DDD0] dark:border-[#2A3830] hover:border-[#1F4E3D]/45 dark:hover:border-[#9BB39E]/45'
                  }`}
                >
                  <div>
                    <div className="relative overflow-hidden">
                      <PlantImage
                        commonName={displayName}
                        scientificName={item.scientificName}
                        catalogImageUrl={item.imageUrl}
                        category={item.category}
                        alt={displayName}
                        aspectClassName="aspect-[4/3]"
                        className="w-full"
                        imgClassName="transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-safe:group-hover/card:scale-[1.03]"
                      />
                      <span
                        data-testid="catalog-care-badge"
                        className={`pointer-events-none absolute top-2.5 left-2.5 inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-semibold backdrop-blur-xs shadow-xs ${catalogCareBadge.toneClass}`}
                      >
                        <Sprout className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>{catalogCareBadge.label}</span>
                      </span>
                    </div>

                    <div className="p-4 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wide text-[#1F4E3D] dark:text-[#9BB39E]">
                          {plantTypeLabel}
                        </span>
                      </div>
                      <h2 className="font-display text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6] truncate">
                        {displayName}
                      </h2>

                      <div className="text-xs text-[#526057] dark:text-[#B9C5BD] space-y-1">
                        <p className="flex items-center gap-1.5">
                          <Sun className="w-3.5 h-3.5 text-[#1F4E3D] dark:text-[#9BB39E] shrink-0" />
                          <span className="truncate">{LIGHT_LEVEL_LABELS[item.lightNeeds]}</span>
                        </p>
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-tabular">
                          <span className="inline-flex items-center gap-1">
                            <Droplets className="w-3.5 h-3.5 text-[#1F4E3D] dark:text-[#9BB39E]" />
                            {isHi ? `हर ${item.waterFrequencyDays} दिन` : `Every ${item.waterFrequencyDays}d`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="capitalize font-sans">{item.difficulty}</span>
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-sans font-medium ${
                              item.petSafe
                                ? 'text-[#1F4E3D] dark:text-[#9BB39E]'
                                : 'text-[#C26A4A]'
                            }`}
                          >
                            {item.petSafe ? (isHi ? 'पालतू-सुरक्षित' : 'Pet-safe') : isHi ? 'पालतू सावधानी' : 'Pet-caution'}
                          </span>
                        </p>
                      </div>

                      <p className="text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                        {tailoredTip}
                      </p>

                      <ScientificDetailsToggle
                        compact
                        commonName={displayName}
                        scientificName={item.scientificName}
                        family={item.family}
                        language={language}
                      />

                      <div className="pt-1">
                        <ExplainSimplyButton
                          compact
                          language={language}
                          topic={`Care for ${displayName}`}
                          context={`Water every ${item.waterFrequencyDays} days, Light: ${item.lightDescription}, Soil: ${item.soilType || ''}`}
                          fallbackCareText={`${tailoredTip} ${item.careSummary}`}
                        />
                      </div>
                    </div>
                  </div>

                  <div className="px-4 pb-4 pt-1 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => openDetail(item)}
                      className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3 py-2 text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6] hover:bg-[#F3EFE6] dark:hover:bg-[#223028] min-h-[44px]"
                    >
                      View Details
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSelectItem(item)}
                      className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold min-h-[44px] transition-colors ${
                        isSelected
                          ? 'bg-[#1F4E3D] text-[#FAF8F3]'
                          : 'bg-[#EBF0EA] dark:bg-[#223028] text-[#1F4E3D] dark:text-[#D9E5DC] hover:bg-[#DDE6DC]'
                      }`}
                    >
                      {isSelected ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                      <span>{isSelected ? 'Selected' : 'Select'}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {filteredItems.length > visibleItems.length && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((n) => n + 24)}
                className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-6 py-3 text-xs sm:text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] hover:border-[#1F4E3D] min-h-[46px]"
              >
                Show More ({filteredItems.length - visibleItems.length} remaining)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
