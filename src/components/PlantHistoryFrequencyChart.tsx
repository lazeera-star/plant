import React, { useMemo, useState } from 'react';
import { Activity, Droplets, HeartPulse } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { addDays, daysBetween, formatLocalDate } from '../lib/scheduler';
import { SelectableListMenu } from './SelectableListMenu';
import type {
  Plant,
  PlantCareProfile,
  PlantHealthEntry,
  PlantScanRecord,
  SupportedLanguage,
  TaskHistoryEntry,
} from '../types';

export type ChartRangeDays = 14 | 30 | 90;
export type ChartSeriesFilter = 'all' | 'watering' | 'health';

export interface HistoryChartEventDetail {
  date: string;
  kind: 'watering' | 'health_issue' | 'health_resolved' | 'diagnose_scan';
  label: string;
  detail?: string;
}

export interface HistoryChartBucket {
  key: string;
  startDate: string;
  endDate: string;
  label: string;
  rangeLabel: string;
  waterings: number;
  healthIssues: number;
  healthResolved: number;
  healthTotal: number;
  events: HistoryChartEventDetail[];
}

export interface PlantHistoryFrequencySummary {
  buckets: HistoryChartBucket[];
  totalWaterings: number;
  totalHealthEvents: number;
  activeIssuesInRange: number;
  resolvedEventsInRange: number;
  avgWateringIntervalDays: number | null;
  targetWateringIntervalDays: number;
  hasAnyEvents: boolean;
}

const YYYY_MM_DD_RE = /^\d{4}-\d{2}-\d{2}$/;

export function extractHistoryDate(raw: unknown): string | null {
  if (!raw) return null;
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime()) ? null : formatLocalDate(raw);
  }
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : formatLocalDate(d);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (YYYY_MM_DD_RE.test(trimmed)) return trimmed;
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return formatLocalDate(parsed);
    }
    const prefix = trimmed.slice(0, 10);
    if (YYYY_MM_DD_RE.test(prefix)) return prefix;
  }
  return null;
}

function formatShortAxisDate(dateStr: string, language: SupportedLanguage): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const utcDate = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat(language === 'hi' ? 'hi-IN' : 'en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(utcDate);
}

function formatRangeLabel(
  startDate: string,
  endDate: string,
  language: SupportedLanguage,
): string {
  if (startDate === endDate) {
    return formatShortAxisDate(startDate, language);
  }
  return `${formatShortAxisDate(startDate, language)} – ${formatShortAxisDate(endDate, language)}`;
}

export function buildPlantHistoryFrequencySeries(params: {
  plant: Plant;
  profile?: Pick<PlantCareProfile, 'wateringIntervalDays'>;
  careLogs?: TaskHistoryEntry[];
  healthEntries?: PlantHealthEntry[];
  plantScans?: PlantScanRecord[];
  rangeDays: ChartRangeDays;
  todayStr?: string;
  language: SupportedLanguage;
}): PlantHistoryFrequencySummary {
  const {
    plant,
    profile,
    careLogs = [],
    healthEntries = [],
    plantScans = [],
    rangeDays,
    todayStr,
    language,
  } = params;

  const isHi = language === 'hi';
  const endDate =
    todayStr && YYYY_MM_DD_RE.test(todayStr) ? todayStr : formatLocalDate(new Date());
  const stepDays = rangeDays === 14 ? 1 : rangeDays === 30 ? 3 : 7;
  const bucketCount = rangeDays === 14 ? 14 : rangeDays === 30 ? 10 : 13;
  const totalWindowDays = bucketCount * stepDays;
  const windowStartDate = addDays(endDate, -(totalWindowDays - 1));

  const buckets: HistoryChartBucket[] = [];
  for (let i = 0; i < bucketCount; i++) {
    const bStart = addDays(windowStartDate, i * stepDays);
    const bEnd = addDays(bStart, stepDays - 1);
    buckets.push({
      key: bStart,
      startDate: bStart,
      endDate: bEnd,
      label: formatShortAxisDate(bStart, language),
      rangeLabel: formatRangeLabel(bStart, bEnd, language),
      waterings: 0,
      healthIssues: 0,
      healthResolved: 0,
      healthTotal: 0,
      events: [],
    });
  }

  const findBucketForDate = (dateStr: string | null): HistoryChartBucket | null => {
    if (!dateStr || !YYYY_MM_DD_RE.test(dateStr)) return null;
    const offset = daysBetween(windowStartDate, dateStr);
    if (offset < 0 || offset >= totalWindowDays) return null;
    const idx = Math.floor(offset / stepDays);
    return buckets[idx] || null;
  };

  // 1. Watering events from careLogs + fallback to plant.lastWateredDate/At
  const allWateringDates = new Set<string>();
  const loggedWateringDates = new Set<string>();

  for (const log of careLogs) {
    if (log.plantId !== plant.id) continue;
    if (log.taskType !== 'watering' || log.outcome !== 'completed') continue;
    const d = extractHistoryDate(log.completedAt);
    if (!d) continue;
    allWateringDates.add(d);
    loggedWateringDates.add(d);
    const bucket = findBucketForDate(d);
    if (bucket) {
      bucket.waterings += 1;
      bucket.events.push({
        date: d,
        kind: 'watering',
        label: isHi ? 'पानी दिया गया' : 'Watered',
        detail: log.notes || undefined,
      });
    }
  }

  const lastWateredFallback =
    (plant.lastWateredDate && YYYY_MM_DD_RE.test(plant.lastWateredDate)
      ? plant.lastWateredDate
      : null) || extractHistoryDate(plant.lastWateredAt);

  if (lastWateredFallback) {
    allWateringDates.add(lastWateredFallback);
    if (!loggedWateringDates.has(lastWateredFallback)) {
      const bucket = findBucketForDate(lastWateredFallback);
      if (bucket) {
        bucket.waterings += 1;
        bucket.events.push({
          date: lastWateredFallback,
          kind: 'watering',
          label: isHi ? 'पिछला दर्ज पानी' : 'Last watered',
        });
      }
    }
  }

  // 2. Health history entries for this plant
  const healthDatesWithEntries = new Set<string>();
  for (const entry of healthEntries) {
    if (entry.plantId !== plant.id) continue;
    const d = extractHistoryDate(entry.eventDate) || extractHistoryDate(entry.createdAt);
    if (!d) continue;
    healthDatesWithEntries.add(d);
    const bucket = findBucketForDate(d);
    if (!bucket) continue;
    const isResolvedOrRecovery =
      Boolean(entry.resolved) || entry.issueType === 'recovery_progress';
    if (isResolvedOrRecovery) {
      bucket.healthResolved += 1;
    } else {
      bucket.healthIssues += 1;
    }
    bucket.healthTotal += 1;
    bucket.events.push({
      date: d,
      kind: isResolvedOrRecovery ? 'health_resolved' : 'health_issue',
      label: entry.issueType.replace(/_/g, ' '),
      detail: entry.description,
    });
  }

  // 3. Leaf diagnosis scans for this plant (when not already covered on same date)
  for (const scan of plantScans) {
    if (scan.plantId !== plant.id || scan.mode !== 'diagnose') continue;
    const d = extractHistoryDate(scan.createdAt);
    if (!d || healthDatesWithEntries.has(d)) continue;
    const bucket = findBucketForDate(d);
    if (!bucket) continue;
    const isHealthyScan =
      scan.category === 'healthy' ||
      scan.likelyIssue?.trim().toLowerCase() === 'healthy';
    if (isHealthyScan) {
      bucket.healthResolved += 1;
    } else {
      bucket.healthIssues += 1;
    }
    bucket.healthTotal += 1;
    bucket.events.push({
      date: d,
      kind: 'diagnose_scan',
      label:
        scan.likelyIssue ||
        (isHealthyScan
          ? isHi
            ? 'पत्ती जांच: स्वस्थ'
            : 'Leaf scan: healthy'
          : isHi
            ? 'पत्ती जांच'
            : 'Leaf scan'),
      detail: scan.explanation || undefined,
    });
  }

  // Compute summary stats
  let totalWaterings = 0;
  let activeIssuesInRange = 0;
  let resolvedEventsInRange = 0;
  for (const b of buckets) {
    b.events.sort((a, c) => c.date.localeCompare(a.date));
    totalWaterings += b.waterings;
    activeIssuesInRange += b.healthIssues;
    resolvedEventsInRange += b.healthResolved;
  }

  const sortedWaterDatesInWindow = Array.from(allWateringDates)
    .filter((d) => d >= windowStartDate && d <= endDate)
    .sort();
  const sortedWaterDatesAll = Array.from(allWateringDates).sort();
  const cadenceDates =
    sortedWaterDatesInWindow.length >= 2
      ? sortedWaterDatesInWindow
      : sortedWaterDatesAll.length >= 2
        ? sortedWaterDatesAll
        : [];

  let avgWateringIntervalDays: number | null = null;
  if (cadenceDates.length >= 2) {
    const span = daysBetween(cadenceDates[0], cadenceDates[cadenceDates.length - 1]);
    if (span >= 0) {
      avgWateringIntervalDays =
        Math.round((span / (cadenceDates.length - 1)) * 10) / 10;
    }
  }

  const totalHealthEvents = activeIssuesInRange + resolvedEventsInRange;
  return {
    buckets,
    totalWaterings,
    totalHealthEvents,
    activeIssuesInRange,
    resolvedEventsInRange,
    avgWateringIntervalDays,
    targetWateringIntervalDays: Math.max(1, profile?.wateringIntervalDays || 7),
    hasAnyEvents: totalWaterings > 0 || totalHealthEvents > 0,
  };
}

interface PlantHistoryFrequencyChartProps {
  plant: Plant;
  profile?: Pick<PlantCareProfile, 'wateringIntervalDays'>;
  careLogs?: TaskHistoryEntry[];
  healthEntries?: PlantHealthEntry[];
  plantScans?: PlantScanRecord[];
  todayStr?: string;
  language: SupportedLanguage;
  onLogHealthCheck?: () => void;
}

interface TooltipPayloadItem {
  dataKey?: string;
  value?: number;
  payload?: HistoryChartBucket;
}

const CustomChartTooltip: React.FC<{
  active?: boolean;
  payload?: TooltipPayloadItem[];
  language: SupportedLanguage;
}> = ({ active, payload, language }) => {
  if (!active || !payload || payload.length === 0) return null;
  const bucket = payload[0]?.payload;
  if (!bucket) return null;
  const isHi = language === 'hi';

  return (
    <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3 py-2.5 shadow-md text-xs space-y-1 max-w-[220px]">
      <p className="font-semibold text-[#1D2923] dark:text-[#F3EFE6] font-mono-tabular">
        {bucket.rangeLabel}
      </p>
      <div className="space-y-0.5 text-[#526057] dark:text-[#B9C5BD]">
        <p className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#1F4E3D] dark:bg-[#5E9C7B]" />
            {isHi ? 'पानी देना' : 'Waterings'}
          </span>
          <span className="font-mono-tabular font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {bucket.waterings}
          </span>
        </p>
        <p className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#C26A4A]" />
            {isHi ? 'स्वास्थ्य समस्याएं' : 'Health alerts'}
          </span>
          <span className="font-mono-tabular font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {bucket.healthIssues}
          </span>
        </p>
        <p className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-[#D97706]" />
            {isHi ? 'ठीक / स्वस्थ जांच' : 'Resolved / checks'}
          </span>
          <span className="font-mono-tabular font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {bucket.healthResolved}
          </span>
        </p>
      </div>
    </div>
  );
};

export const PlantHistoryFrequencyChart: React.FC<PlantHistoryFrequencyChartProps> = ({
  plant,
  profile,
  careLogs = [],
  healthEntries = [],
  plantScans = [],
  todayStr,
  language,
  onLogHealthCheck,
}) => {
  const isHi = language === 'hi';
  const [rangeDays, setRangeDays] = useState<ChartRangeDays>(30);
  const [seriesFilter, setSeriesFilter] = useState<ChartSeriesFilter>('all');
  const [selectedBucketKey, setSelectedBucketKey] = useState<string | null>(null);

  const summary = useMemo(
    () =>
      buildPlantHistoryFrequencySeries({
        plant,
        profile,
        careLogs,
        healthEntries,
        plantScans,
        rangeDays,
        todayStr,
        language,
      }),
    [careLogs, healthEntries, language, plant, plantScans, profile, rangeDays, todayStr],
  );

  const selectedBucket = useMemo(() => {
    if (!selectedBucketKey) return null;
    return summary.buckets.find((b) => b.key === selectedBucketKey) || null;
  }, [selectedBucketKey, summary.buckets]);

  const showWatering = seriesFilter === 'all' || seriesFilter === 'watering';
  const showHealth = seriesFilter === 'all' || seriesFilter === 'health';

  return (
    <section
      data-testid="plant-history-frequency-chart"
      aria-label={isHi ? 'पानी और स्वास्थ्य इतिहास आवृत्ति चार्ट' : 'Watering and health history frequency chart'}
      className="rounded-2xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3.5 sm:p-5 space-y-3.5"
    >
      {/* Header + Interactive Range & Series Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#1F4E3D] dark:text-[#9BB39E] shrink-0" aria-hidden="true" />
            <h3 className="font-display text-base sm:text-lg font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {isHi ? 'पानी और स्वास्थ्य आवृत्ति' : 'Watering & Health Frequency'}
            </h3>
          </div>
          <p className="text-xs text-[#526057] dark:text-[#B9C5BD]">
            {isHi
              ? `पिछले ${rangeDays} दिनों में पानी देने और स्वास्थ्य जांच का रुझान`
              : `Logged care cadence and health checkups over the last ${rangeDays} days`}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 w-full sm:w-auto sm:min-w-[260px]">
          <SelectableListMenu<`${ChartRangeDays}`>
            testId="chart-timeframe-select"
            ariaLabel={isHi ? 'समय सीमा चुनें' : 'Select chart timeframe'}
            value={`${rangeDays}` as `${ChartRangeDays}`}
            onChange={(val) => {
              setRangeDays(Number(val) as ChartRangeDays);
              setSelectedBucketKey(null);
            }}
            options={[14, 30, 90].map((days) => ({
              value: `${days}` as `${ChartRangeDays}`,
              label: isHi ? `${days} दिन` : `${days} days`,
            }))}
          />

          <SelectableListMenu<ChartSeriesFilter>
            testId="chart-series-select"
            ariaLabel={isHi ? 'डेटा श्रेणी फ़िल्टर' : 'Filter chart series'}
            value={seriesFilter}
            onChange={setSeriesFilter}
            menuAlign="right"
            options={[
              { value: 'all', label: isHi ? 'सभी डेटा' : 'All logs' },
              { value: 'watering', label: isHi ? 'पानी' : 'Water' },
              { value: 'health', label: isHi ? 'स्वास्थ्य' : 'Health' },
            ]}
          />
        </div>
      </div>

      {/* Compact Metrics Row */}
      <div className="grid grid-cols-1 min-[420px]:grid-cols-3 gap-2 text-xs">
        <div className="rounded-xl bg-white dark:bg-[#1A231E] border border-[#E4DDD0] dark:border-[#2A3830] px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
              {isHi ? `पानी (${rangeDays} दिन)` : `Waterings (${rangeDays}d)`}
            </p>
            <p className="font-mono-tabular text-base font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {summary.totalWaterings}
            </p>
          </div>
          <Droplets className="w-4 h-4 text-[#1F4E3D] dark:text-[#9BB39E] shrink-0" aria-hidden="true" />
        </div>

        <div className="rounded-xl bg-white dark:bg-[#1A231E] border border-[#E4DDD0] dark:border-[#2A3830] px-3 py-2.5">
          <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
            {isHi ? 'औसत अंतराल' : 'Avg Cadence'}
          </p>
          <p className="font-mono-tabular text-base font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {summary.avgWateringIntervalDays !== null
              ? isHi
                ? `${summary.avgWateringIntervalDays} दिन`
                : `${summary.avgWateringIntervalDays}d`
              : isHi
                ? 'पर्याप्त डेटा नहीं'
                : '—'}
          </p>
          <p className="text-[11px] text-[#6B7A71] dark:text-[#9BB39E] font-mono-tabular">
            {isHi
              ? `लक्ष्य: हर ${summary.targetWateringIntervalDays} दिन`
              : `Target: ${summary.targetWateringIntervalDays}d`}
          </p>
        </div>

        <div className="rounded-xl bg-white dark:bg-[#1A231E] border border-[#E4DDD0] dark:border-[#2A3830] px-3 py-2.5 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-[11px] text-[#526057] dark:text-[#9BB39E]">
              {isHi ? 'स्वास्थ्य प्रविष्टियां' : 'Health Logs'}
            </p>
            <p className="font-mono-tabular text-base font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
              {summary.totalHealthEvents}
            </p>
            {summary.totalHealthEvents > 0 && (
              <p className="text-[11px] text-[#6B7A71] dark:text-[#9BB39E]">
                {isHi
                  ? `${summary.activeIssuesInRange} सक्रिय · ${summary.resolvedEventsInRange} ठीक`
                  : `${summary.activeIssuesInRange} alert · ${summary.resolvedEventsInRange} ok`}
              </p>
            )}
          </div>
          <HeartPulse className="w-4 h-4 text-[#C26A4A] shrink-0" aria-hidden="true" />
        </div>
      </div>

      {/* Recharts Bar Visualization */}
      <div className="rounded-xl bg-white dark:bg-[#1A231E] border border-[#E4DDD0] dark:border-[#2A3830] p-2.5 sm:p-3.5 space-y-2.5">
        {!summary.hasAnyEvents ? (
          <div className="py-6 px-3 text-center space-y-2.5">
            <p className="text-xs sm:text-sm text-[#526057] dark:text-[#B9C5BD]">
              {isHi
                ? `पिछले ${rangeDays} दिनों में कोई पानी देने या स्वास्थ्य लॉग दर्ज नहीं हुआ है।`
                : `No watering or health events logged in the last ${rangeDays} days yet.`}
            </p>
            {onLogHealthCheck && (
              <button
                type="button"
                onClick={onLogHealthCheck}
                className="inline-flex items-center justify-center rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] px-3.5 py-2 text-xs font-semibold text-[#1F4E3D] dark:text-[#D9E5DC] min-h-[40px] hover:bg-[#EBF0EA] dark:hover:bg-[#223028]"
              >
                {isHi ? 'स्वास्थ्य जांच जोड़ें' : 'Log a health check'}
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="h-52 sm:h-56 w-full min-w-0">
              <ResponsiveContainer
                width="100%"
                height="100%"
                initialDimension={{ width: 480, height: 216 }}
              >
                <BarChart
                  data={summary.buckets}
                  margin={{ top: 8, right: 8, left: -20, bottom: 2 }}
                  onClick={(state) => {
                    const activeLabel = state?.activeLabel;
                    if (!activeLabel) return;
                    const clicked = summary.buckets.find((b) => b.label === activeLabel);
                    if (clicked) {
                      setSelectedBucketKey((prev) => (prev === clicked.key ? null : clicked.key));
                    }
                  }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="#8E9B92"
                    strokeOpacity={0.22}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11, fill: '#6B7A71' }}
                    tickLine={false}
                    axisLine={{ stroke: '#E4DDD0' }}
                    minTickGap={16}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#6B7A71' }}
                    tickLine={false}
                    axisLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: '#1F4E3D', fillOpacity: 0.06 }}
                    content={<CustomChartTooltip language={language} />}
                  />
                  {showWatering && (
                    <Bar
                      dataKey="waterings"
                      name={isHi ? 'पानी देना' : 'Waterings'}
                      fill="#1F4E3D"
                      radius={[5, 5, 0, 0]}
                      maxBarSize={24}
                      isAnimationActive={false}
                    />
                  )}
                  {showHealth && (
                    <Bar
                      dataKey="healthIssues"
                      stackId="health"
                      name={isHi ? 'स्वास्थ्य समस्या' : 'Health alerts'}
                      fill="#C26A4A"
                      radius={[0, 0, 0, 0]}
                      maxBarSize={24}
                      isAnimationActive={false}
                    />
                  )}
                  {showHealth && (
                    <Bar
                      dataKey="healthResolved"
                      stackId="health"
                      name={isHi ? 'ठीक / जांच' : 'Resolved / healthy'}
                      fill="#D97706"
                      radius={[5, 5, 0, 0]}
                      maxBarSize={24}
                      isAnimationActive={false}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Legend & Mobile Tap Hint */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#E4DDD0]/70 dark:border-[#2A3830]/70 text-[11px] text-[#526057] dark:text-[#B9C5BD]">
              <div className="flex flex-wrap items-center gap-3">
                {showWatering && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#1F4E3D]" />
                    {isHi ? 'पानी देना' : 'Watered'}
                  </span>
                )}
                {showHealth && (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#C26A4A]" />
                      {isHi ? 'स्वास्थ्य समस्या' : 'Health alert'}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#D97706]" />
                      {isHi ? 'ठीक / जांच' : 'Resolved / check'}
                    </span>
                  </>
                )}
              </div>
              <span className="text-[11px] opacity-80">
                {isHi ? 'विवरण देखने के लिए बार पर टैप करें' : 'Tap any bar to inspect dates'}
              </span>
            </div>
          </>
        )}

        {/* Selected Period Detail Drawer (great for mobile touchscreens) */}
        {selectedBucket && (
          <div
            data-testid="plant-history-selected-bucket"
            className="rounded-xl bg-[#FAF8F3] dark:bg-[#111714] border border-[#E4DDD0] dark:border-[#2A3830] p-3 text-xs space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-[#1D2923] dark:text-[#F3EFE6] font-mono-tabular">
                {selectedBucket.rangeLabel}
              </p>
              <button
                type="button"
                onClick={() => setSelectedBucketKey(null)}
                className="text-[11px] font-semibold text-[#1F4E3D] dark:text-[#9BB39E] hover:underline px-1.5 py-0.5"
              >
                {isHi ? 'बंद करें' : 'Close'}
              </button>
            </div>
            {selectedBucket.events.length === 0 ? (
              <p className="text-[#526057] dark:text-[#B9C5BD]">
                {isHi ? 'इस अवधि में कोई गतिविधि दर्ज नहीं है।' : 'No care or health events recorded in this period.'}
              </p>
            ) : (
              <ul className="space-y-1">
                {selectedBucket.events.map((ev, idx) => (
                  <li
                    key={`${ev.date}-${ev.kind}-${idx}`}
                    className="flex flex-wrap items-baseline gap-1.5 text-[#1D2923] dark:text-[#E5EBE7]"
                  >
                    <span className="font-mono-tabular text-[11px] text-[#526057] dark:text-[#9BB39E]">
                      {ev.date}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold capitalize">{ev.label}</span>
                    {ev.detail && (
                      <span className="text-[#526057] dark:text-[#B9C5BD] truncate max-w-full">
                        — {ev.detail}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
