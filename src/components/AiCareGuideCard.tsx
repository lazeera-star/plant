import React, { useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  ChevronDown,
  Droplets,
  ExternalLink,
  Flower2,
  Globe,
  Lightbulb,
  RefreshCw,
  Scissors,
  Sparkles,
  Sprout,
  Sun,
} from 'lucide-react';
import { sanitizeClientErrorMessage } from '../lib/apiClient';
import { getDisplayCommonName } from '../lib/botanicalPlainLanguage';
import type { PlantCareGuide, SupportedLanguage } from '../types';

interface AiCareGuideCardProps {
  guide: PlantCareGuide | null;
  loading?: boolean;
  error?: string | null;
  language?: SupportedLanguage;
  compact?: boolean;
  onRefresh?: () => void;
  titleOverride?: string;
}

export const AiCareGuideCard: React.FC<AiCareGuideCardProps> = ({
  guide,
  loading = false,
  error = null,
  language = 'en',
  compact = false,
  onRefresh,
  titleOverride,
}) => {
  const isHi = language === 'hi';
  const [showBotanicalNote, setShowBotanicalNote] = useState(false);

  if (loading && !guide) {
    return (
      <section
        aria-busy="true"
        aria-label={isHi ? 'AI देखभाल गाइड तैयार हो रही है' : 'Loading AI Care Guide'}
        className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-4 sm:p-5 space-y-3 animate-pulse"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-1.5 flex-1">
            <div className="h-3.5 w-36 rounded bg-[#E4DDD0] dark:bg-[#2A3830]" />
            <div className="h-5 w-48 rounded bg-[#E4DDD0] dark:bg-[#2A3830]" />
          </div>
          <div className="h-9 w-28 rounded-xl bg-[#E4DDD0] dark:bg-[#2A3830]" />
        </div>
        <div className="grid sm:grid-cols-2 gap-2.5">
          <div className="h-20 rounded-xl bg-white dark:bg-[#1A231E]" />
          <div className="h-20 rounded-xl bg-white dark:bg-[#1A231E]" />
          <div className="h-20 rounded-xl bg-white dark:bg-[#1A231E]" />
          <div className="h-20 rounded-xl bg-white dark:bg-[#1A231E]" />
        </div>
      </section>
    );
  }

  if (error && !guide) {
    return (
      <section
        role="alert"
        className="rounded-2xl border border-[#C26A4A]/35 bg-[#FDF2EE] dark:bg-[#3A211A] p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#9A3412] dark:text-[#FCA5A5]"
      >
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {isHi
              ? 'कुछ गड़बड़ हो गई, कृपया फिर से कोशिश करें'
              : sanitizeClientErrorMessage(error, 'Something went wrong, try again')}
          </span>
        </div>
        {onRefresh && (
          <button
            type="button"
            onClick={onRefresh}
            className="rounded-xl border border-[#C26A4A]/40 bg-white dark:bg-[#1A231E] px-4 py-2 text-xs font-semibold min-h-[48px] min-w-[48px]"
          >
            {isHi ? 'फिर से कोशिश करें' : 'Retry'}
          </button>
        )}
      </section>
    );
  }

  if (!guide) return null;

  const displayName = getDisplayCommonName(
    guide.localizedCommonName || guide.commonName,
    guide.scientificName,
    language,
  );
  const hasScientific =
    guide.scientificName &&
    guide.scientificName !== 'Species undetermined' &&
    guide.scientificName !== 'Species to confirm';

  return (
    <section
      data-testid="ai-care-guide-card"
      className="rounded-2xl border border-[#CBD5BC] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#141D18] p-4 sm:p-5 space-y-4"
    >
      {/* Header: Common Name first + Source badge + Refresh CTA */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 rounded-md border border-[#123524]/25 dark:border-[#9BB39E]/30 bg-[#E4EAD9] dark:bg-[#223028] px-2 py-0.5 text-[11px] font-semibold text-[#123524] dark:text-[#D9E5DC]">
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>{guide.sourceBadge || (isHi ? 'AI देखभाल गाइड' : 'AI Care Guide')}</span>
            </span>
            {guide.cached && (
              <span className="text-[11px] font-medium text-[#526057] dark:text-[#9BB39E]">
                · {isHi ? 'कैश से त्वरित' : 'Cached'}
              </span>
            )}
          </div>
          <h3 className="font-display text-lg sm:text-xl font-semibold text-[#123524] dark:text-[#F3EFE6] leading-snug">
            {titleOverride || displayName}
          </h3>
        </div>

        {onRefresh && (
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            data-testid="refresh-ai-care-guide-btn"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-3.5 py-2 text-xs font-semibold text-[#123524] dark:text-[#D9E5DC] hover:bg-[#E4EAD9]/60 min-h-[44px] sm:min-h-[38px] disabled:opacity-60 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>
              {loading
                ? isHi
                  ? 'अपडेट हो रहा है...'
                  : 'Refreshing...'
                : isHi
                ? 'AI देखभाल गाइड रीफ्रेश करें'
                : 'Refresh AI Care Guide'}
            </span>
          </button>
        )}
      </div>

      {/* Optional Expandable Simple Botanical / Theory Note */}
      {(guide.botanicalTheoryNote || hasScientific || guide.origin) && (
        <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white/80 dark:bg-[#1A231E]/80 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowBotanicalNote((v) => !v)}
            aria-expanded={showBotanicalNote}
            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-xs font-semibold text-[#1F4E3D] dark:text-[#A9CBB2] min-h-[44px] sm:min-h-[38px]"
          >
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {isHi
                  ? 'सरल वनस्पति व वैज्ञानिक नाम नोट'
                  : 'Simple Botanical / Theory Note'}
              </span>
            </span>
            <ChevronDown
              className={`w-4 h-4 shrink-0 transition-transform ${
                showBotanicalNote ? 'rotate-180' : ''
              }`}
            />
          </button>
          {showBotanicalNote && (
            <div className="px-3.5 pb-3 pt-1 border-t border-[#E4DDD0]/70 dark:border-[#2A3830] space-y-1.5 text-xs text-[#526057] dark:text-[#B9C5BD]">
              {hasScientific && (
                <p>
                  <span className="font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                    {isHi ? 'वैज्ञानिक नाम:' : 'Scientific name:'}
                  </span>{' '}
                  <span className="italic">{guide.scientificName}</span>
                  {guide.family ? ` (${guide.family})` : ''}
                  {guide.origin ? ` · ${isHi ? 'मूल स्थान:' : 'Origin:'} ${guide.origin}` : ''}
                </p>
              )}
              {guide.botanicalTheoryNote && (
                <p className="leading-relaxed text-[#1D2923] dark:text-[#E5EBE7]">
                  {guide.botanicalTheoryNote}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Structured Care Cards */}
      <div className={`grid gap-3 text-xs ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-2 lg:grid-cols-3'}`}>
        {/* Watering + Weather Hints */}
        <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 space-y-1.5">
          <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Droplets className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'पानी देना' : 'Watering'}</span>
            </span>
            <span className="font-mono-tabular text-[11px] rounded-md bg-[#E4EAD9] dark:bg-[#223028] px-2 py-0.5 text-[#123524] dark:text-[#D9E5DC]">
              {isHi ? `हर ${guide.watering.frequencyDays} दिन` : `Every ${guide.watering.frequencyDays}d`}
            </span>
          </p>
          <p className="text-[#1D2923] dark:text-[#F3EFE6] leading-relaxed">
            {guide.watering.summary}
          </p>
          <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
            <span className="font-semibold">{isHi ? 'मात्रा:' : 'Amount:'}</span>{' '}
            {guide.watering.amount}
          </p>
          {guide.watering.weatherAdjustmentHints && (
            <p className="text-[11px] text-[#1F4E3D] dark:text-[#A9CBB2] leading-relaxed pt-0.5">
              <span className="font-semibold">{isHi ? 'मौसम टिप:' : 'Weather tip:'}</span>{' '}
              {guide.watering.weatherAdjustmentHints}
            </p>
          )}
        </div>

        {/* Sunlight + Placement */}
        <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 space-y-1.5">
          <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E] flex items-center gap-1.5">
            <Sun className="w-3.5 h-3.5 shrink-0" />
            <span>{isHi ? 'धूप व स्थान' : 'Sunlight & Placement'}</span>
          </p>
          <p className="font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {guide.sunlight.summary}
          </p>
          <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
            {guide.sunlight.placementAdvice}
          </p>
          <p className="text-[11px] text-[#526057] dark:text-[#9BB39E] pt-0.5">
            {guide.humidity} · {guide.temperatureRange}
          </p>
        </div>

        {/* Soil Mix */}
        <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 space-y-1.5">
          <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E] flex items-center gap-1.5">
            <Sprout className="w-3.5 h-3.5 shrink-0" />
            <span>{isHi ? 'मिट्टी और ड्रेनेज' : 'Soil & Potting Mix'}</span>
          </p>
          <p className="text-[#1D2923] dark:text-[#F3EFE6] leading-relaxed">
            {guide.soilMix}
          </p>
        </div>

        {/* Fertilization + When to Pause */}
        <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 space-y-1.5">
          <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Flower2 className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'खाद व पोषण' : 'Fertilization'}</span>
            </span>
            <span className="font-mono-tabular text-[11px] rounded-md bg-[#E4EAD9] dark:bg-[#223028] px-2 py-0.5 text-[#123524] dark:text-[#D9E5DC]">
              {isHi
                ? `हर ${guide.fertilization.frequencyDays} दिन`
                : `Every ${guide.fertilization.frequencyDays}d`}
            </span>
          </p>
          <p className="font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
            {guide.fertilization.fertilizerType}
          </p>
          <p className="text-[11px] text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
            {guide.fertilization.scheduleNote}
          </p>
          <p className="text-[11px] text-[#8B4D35] dark:text-[#E5B8A5] leading-relaxed pt-0.5">
            <span className="font-semibold">{isHi ? 'कब रोकें:' : 'When to pause:'}</span>{' '}
            {guide.fertilization.whenToPause}
          </p>
        </div>

        {/* Pruning & Upkeep */}
        <div className="rounded-xl border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-3.5 space-y-1.5">
          <p className="font-semibold text-[#1F4E3D] dark:text-[#9BB39E] flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5">
              <Scissors className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'कटाई-छंटाई व रखरखाव' : 'Pruning & Upkeep'}</span>
            </span>
            <span className="font-mono-tabular text-[11px] rounded-md bg-[#F7F3E8] dark:bg-[#111714] px-2 py-0.5 text-[#526057] dark:text-[#9BB39E]">
              {isHi ? `हर ${guide.pruning.intervalDays} दिन` : `Every ${guide.pruning.intervalDays}d`}
            </span>
          </p>
          <p className="text-[#1D2923] dark:text-[#F3EFE6] leading-relaxed">
            {guide.pruning.guidance}
          </p>
        </div>

        {/* Beginner Tips */}
        {guide.beginnerTips && guide.beginnerTips.length > 0 && (
          <div className="rounded-xl border border-[#E6CE82]/60 dark:border-[#4A3F1F] bg-[#F9E8B2]/45 dark:bg-[#2B2514]/70 p-3.5 space-y-1.5">
            <p className="font-semibold text-[#5A4304] dark:text-[#F6DC8C] flex items-center gap-1.5">
              <Lightbulb className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'शुरुआती आसान सुझाव' : 'Beginner Care Tips'}</span>
            </p>
            <ul className="space-y-1 text-[11px] text-[#3D2E06] dark:text-[#F3EFE6] list-disc pl-4 leading-relaxed">
              {guide.beginnerTips.slice(0, 3).map((tip, idx) => (
                <li key={idx}>{tip}</li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Verified Web Sources */}
      {(() => {
        const safeSources = (guide.sources || [])
          .filter((s) => s?.url && /^https?:\/\//i.test(s.url))
          .slice(0, 5);
        if (safeSources.length === 0) return null;
        return (
          <div className="border-t border-[#E4DDD0] dark:border-[#2A3830] pt-3 space-y-2">
            <p className="text-[11px] font-semibold text-[#1F4E3D] dark:text-[#9BB39E] flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'सत्यापित वेब स्रोत' : 'Verified Web Sources'}</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {safeSources.map((src, idx) => (
                <a
                  key={`${src.url}-${idx}`}
                  href={src.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E4DDD0] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-2.5 py-1 text-[11px] text-[#1F4E3D] dark:text-[#D9E5DC] hover:underline"
                >
                  <span className="truncate max-w-[220px]">
                    {src.publisher}: {src.title.slice(0, 42)}
                  </span>
                  <ExternalLink className="w-3 h-3 shrink-0 opacity-75" />
                </a>
              ))}
            </div>
          </div>
        );
      })()}
    </section>
  );
};
