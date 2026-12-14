import React, { useMemo, useState } from 'react';
import {
  CloudLightning,
  CloudRain,
  Compass,
  Droplets,
  Pause,
  Play,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Wind,
} from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import {
  evaluateRadarStormAndHumidityAlerts,
  type RadarAlertSeverity,
} from '../lib/weatherRadarAlerts';
import { formatTime12h } from '../lib/timeFormat';
import type { Plant, SupportedLanguage, WeatherCacheEntry } from '../types';

type RadarLayerMode = 'storm' | 'humidity';

interface LiveWeatherRadarWidgetProps {
  language?: SupportedLanguage;
  weatherCache?: WeatherCacheEntry | null;
  weatherBusy?: boolean;
  plants: Plant[];
  onRefreshWeather?: (opts?: {
    lat?: number;
    lon?: number;
    city?: string;
    forceRefresh?: boolean;
  }) => Promise<unknown>;
  onRequestGps?: () => void;
  onOpenCityPicker?: () => void;
}

function severityStyles(severity: RadarAlertSeverity): {
  card: string;
  badge: string;
  icon: string;
} {
  if (severity === 'warning') {
    return {
      card: 'border-[#C26A4A]/45 bg-[#FDF2EE] dark:bg-[#351F19] dark:border-[#C26A4A]/40',
      badge: 'bg-[#C26A4A] text-white',
      icon: 'text-[#B24A2B] dark:text-[#FCA5A5]',
    };
  }
  if (severity === 'advisory') {
    return {
      card: 'border-[#D97706]/40 bg-[#FEF8ED] dark:bg-[#2C2314] dark:border-[#D97706]/40',
      badge: 'bg-[#B45309] text-white',
      icon: 'text-[#B45309] dark:text-[#FCD34D]',
    };
  }
  return {
    card: 'border-[#CBD5BC] dark:border-[#2A3B31] bg-[#F3F6EE] dark:bg-[#19261F]',
    badge: 'bg-[#1F4E3D] text-[#F7F3E8]',
    icon: 'text-[#1F4E3D] dark:text-[#9BB39E]',
  };
}

export const LiveWeatherRadarWidget: React.FC<LiveWeatherRadarWidgetProps> = ({
  language = 'en',
  weatherCache,
  weatherBusy = false,
  plants,
  onRefreshWeather,
  onRequestGps,
  onOpenCityPicker,
}) => {
  const isHi = language === 'hi';
  const reduceMotion = useReducedMotion();
  const [layer, setLayer] = useState<RadarLayerMode>('storm');
  const [sweepActive, setSweepActive] = useState(true);

  const assessment = useMemo(
    () => evaluateRadarStormAndHumidityAlerts(weatherCache, plants, language),
    [weatherCache, plants, language],
  );

  const updatedTimeLabel = useMemo(() => {
    if (!weatherCache?.fetchedAt) return null;
    const dt = new Date(weatherCache.fetchedAt);
    if (Number.isNaN(dt.getTime())) return null;
    const hh = String(dt.getHours()).padStart(2, '0');
    const mm = String(dt.getMinutes()).padStart(2, '0');
    return formatTime12h(`${hh}:${mm}`);
  }, [weatherCache?.fetchedAt]);

  const stormStyle = severityStyles(assessment.stormAlert.severity);
  const humidityStyle = severityStyles(assessment.humidityAlert.severity);

  // Compute deterministic radar storm cells positioned by real lat/lon & intensity
  const radarCells = useMemo(() => {
    if (!assessment.connected) return [];
    const seed = Math.abs(
      Math.round(((weatherCache?.latitude ?? 12) * 17 + (weatherCache?.longitude ?? 77) * 31) % 360),
    );
    const intensity = assessment.stormIntensity;
    const count = intensity >= 70 ? 5 : intensity >= 38 ? 3 : intensity >= 15 ? 2 : 1;

    return Array.from({ length: count }).map((_, idx) => {
      const angleRad = (((seed + idx * 71) % 360) * Math.PI) / 180;
      const dist = 16 + ((idx * 19 + (seed % 15)) % 42);
      const cx = 100 + Math.cos(angleRad) * dist;
      const cy = 100 + Math.sin(angleRad) * dist;
      const r = intensity >= 70 ? 18 + (idx % 3) * 6 : intensity >= 38 ? 14 + (idx % 2) * 5 : 10;
      return { cx, cy, r, idx };
    });
  }, [assessment.connected, assessment.stormIntensity, weatherCache?.latitude, weatherCache?.longitude]);

  const humidityRingRadius = Math.max(24, Math.min(82, Math.round(22 + assessment.humidityLevel * 0.6)));
  const animateSweep = sweepActive && !reduceMotion && assessment.connected;

  return (
    <section
      data-testid="live-weather-radar-widget"
      aria-label={isHi ? 'लाइव मौसम रडार और तूफ़ान अलर्ट' : 'Live Weather Radar & Storm Alerts'}
      className="rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] p-4 sm:p-6 space-y-4 overflow-hidden"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#123524] text-[#A9DFBF] flex items-center justify-center shrink-0">
            <Radar className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-base sm:text-lg font-semibold text-[#123524] dark:text-[#F3EFE6]">
                {isHi ? 'लाइव मौसम रडार' : 'Live Weather Radar'}
              </h2>
              {assessment.connected && (
                <span className="inline-flex items-center gap-1.5 rounded-md bg-[#E4EAD9] dark:bg-[#223329] px-2 py-0.5 text-[11px] font-semibold text-[#123524] dark:text-[#A9DFBF]">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      assessment.stormAlert.severity === 'warning'
                        ? 'bg-[#C26A4A]'
                        : 'bg-[#1F8A5B]'
                    } ${animateSweep ? 'animate-pulse' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{isHi ? 'लाइव' : 'LIVE'}</span>
                </span>
              )}
            </div>
            <p className="text-xs text-[#526057] dark:text-[#9BB39E] truncate">
              {weatherCache
                ? `${weatherCache.locationLabel} · ${weatherCache.latitude.toFixed(2)}°, ${weatherCache.longitude.toFixed(2)}°${
                    updatedTimeLabel ? ` · ${isHi ? 'अपडेट' : 'Updated'} ${updatedTimeLabel}` : ''
                  }`
                : isHi
                ? 'रियल-टाइम तूफ़ान और नमी अलर्ट के लिए स्थान जोड़ें'
                : 'Real-time storm cell & ambient humidity alerts for your garden'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Layer Switcher */}
          <div
            role="group"
            aria-label={isHi ? 'रडार लेयर चुनें' : 'Select radar layer'}
            className="inline-flex items-center rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-0.5"
          >
            <button
              type="button"
              onClick={() => setLayer('storm')}
              aria-pressed={layer === 'storm'}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold min-h-[36px] transition-colors ${
                layer === 'storm'
                  ? 'bg-[#123524] text-[#F7F3E8]'
                  : 'text-[#526057] dark:text-[#B9C5BD] hover:text-[#123524]'
              }`}
            >
              <CloudLightning className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'तूफ़ान' : 'Storm'}</span>
            </button>
            <button
              type="button"
              onClick={() => setLayer('humidity')}
              aria-pressed={layer === 'humidity'}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold min-h-[36px] transition-colors ${
                layer === 'humidity'
                  ? 'bg-[#123524] text-[#F7F3E8]'
                  : 'text-[#526057] dark:text-[#B9C5BD] hover:text-[#123524]'
              }`}
            >
              <Droplets className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'नमी' : 'Humidity'}</span>
            </button>
          </div>

          {assessment.connected && !reduceMotion && (
            <button
              type="button"
              onClick={() => setSweepActive((v) => !v)}
              aria-label={sweepActive ? (isHi ? 'रडार रोकें' : 'Pause radar sweep') : isHi ? 'रडार चलाएँ' : 'Resume radar sweep'}
              className="inline-flex items-center justify-center rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] text-[#123524] dark:text-[#D9E5DC] min-h-[38px] min-w-[38px]"
            >
              {sweepActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>
          )}

          {assessment.connected && onRefreshWeather && (
            <button
              type="button"
              disabled={weatherBusy}
              onClick={() => void onRefreshWeather({ forceRefresh: true })}
              aria-label={isHi ? 'रडार डेटा रिफ्रेश करें' : 'Refresh radar data'}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#123524] px-3 py-1.5 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[38px] disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${weatherBusy ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{isHi ? 'रिफ्रेश' : 'Scan'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Radar + Live Alerts Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* Left: Live Radar Scope */}
        <div className="lg:col-span-5 rounded-2xl border border-[#1E3A2D] bg-[#0D2118] text-[#D8EDE1] p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#8DB69F]">
            <span>
              {layer === 'storm'
                ? isHi
                  ? 'मोड: वर्षा व तूफ़ान सेल'
                  : 'LAYER: PRECIP & STORM'
                : isHi
                ? 'मोड: सापेक्ष नमी क्षेत्र'
                : 'LAYER: RELATIVE HUMIDITY'}
            </span>
            <span>50 km</span>
          </div>

          <div className="relative mx-auto w-full max-w-[216px] aspect-square flex items-center justify-center">
            <svg
              viewBox="0 0 200 200"
              className="w-full h-full overflow-visible"
              role="img"
              aria-label={
                layer === 'storm'
                  ? `Storm radar scope: ${assessment.stormAlert.headline}`
                  : `Humidity radar scope: ${assessment.humidityAlert.headline}`
              }
            >
              <defs>
                <radialGradient id="radarScopeBg" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#173828" />
                  <stop offset="100%" stopColor="#0A1A13" />
                </radialGradient>
                <linearGradient id="radarSweepGrad" x1="50%" y1="50%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#5EEAD4" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#34D399" stopOpacity="0" />
                </linearGradient>
                <radialGradient id="stormCellSevere" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#F97316" stopOpacity="0.88" />
                  <stop offset="55%" stopColor="#EAB308" stopOpacity="0.45" />
                  <stop offset="100%" stopColor="#22C55E" stopOpacity="0" />
                </radialGradient>
                <radialGradient id="stormCellRain" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.72" />
                  <stop offset="65%" stopColor="#34D399" stopOpacity="0.3" />
                  <stop offset="100%" stopColor="#34D399" stopOpacity="0" />
                </radialGradient>
                <radialGradient id="humidityField" cx="50%" cy="50%" r="50%">
                  <stop
                    offset="0%"
                    stopColor={
                      assessment.humidityLevel <= 30
                        ? '#F59E0B'
                        : assessment.humidityLevel >= 80
                        ? '#38BDF8'
                        : '#34D399'
                    }
                    stopOpacity="0.52"
                  />
                  <stop
                    offset="75%"
                    stopColor={
                      assessment.humidityLevel <= 30
                        ? '#F59E0B'
                        : assessment.humidityLevel >= 80
                        ? '#0284C7'
                        : '#10B981'
                    }
                    stopOpacity="0.18"
                  />
                  <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
                </radialGradient>
              </defs>

              {/* Scope Disk */}
              <circle cx="100" cy="100" r="88" fill="url(#radarScopeBg)" stroke="#295941" strokeWidth="1.5" />

              {/* Concentric Range Rings */}
              <circle cx="100" cy="100" r="64" fill="none" stroke="#224A36" strokeWidth="1" strokeDasharray="3 3" />
              <circle cx="100" cy="100" r="40" fill="none" stroke="#224A36" strokeWidth="1" strokeDasharray="3 3" />
              <circle cx="100" cy="100" r="18" fill="none" stroke="#224A36" strokeWidth="1" />

              {/* Crosshairs */}
              <line x1="100" y1="12" x2="100" y2="188" stroke="#1E4331" strokeWidth="1" />
              <line x1="12" y1="100" x2="188" y2="100" stroke="#1E4331" strokeWidth="1" />

              {/* Compass Labels */}
              <text x="100" y="9" textAnchor="middle" fill="#8DB69F" fontSize="8" fontWeight="700">
                N
              </text>
              <text x="194" y="103" textAnchor="middle" fill="#8DB69F" fontSize="8" fontWeight="700">
                E
              </text>
              <text x="100" y="198" textAnchor="middle" fill="#8DB69F" fontSize="8" fontWeight="700">
                S
              </text>
              <text x="6" y="103" textAnchor="middle" fill="#8DB69F" fontSize="8" fontWeight="700">
                W
              </text>

              {/* Data Layer: Storm Cells or Humidity Field */}
              {assessment.connected && layer === 'storm' && (
                <g data-testid="radar-storm-layer">
                  {radarCells.map((cell) => (
                    <circle
                      key={cell.idx}
                      cx={cell.cx}
                      cy={cell.cy}
                      r={cell.r}
                      fill={
                        assessment.stormAlert.severity === 'warning'
                          ? 'url(#stormCellSevere)'
                          : 'url(#stormCellRain)'
                      }
                    />
                  ))}
                </g>
              )}

              {assessment.connected && layer === 'humidity' && (
                <g data-testid="radar-humidity-layer">
                  <circle cx="100" cy="100" r={humidityRingRadius} fill="url(#humidityField)" />
                  <circle
                    cx="100"
                    cy="100"
                    r={humidityRingRadius}
                    fill="none"
                    stroke={
                      assessment.humidityLevel <= 30
                        ? '#FBBF24'
                        : assessment.humidityLevel >= 80
                        ? '#38BDF8'
                        : '#34D399'
                    }
                    strokeWidth="1.5"
                    strokeDasharray="4 3"
                  />
                </g>
              )}

              {/* Animated Sweep Beam */}
              {assessment.connected && (
                <g
                  className={`[transform-origin:100px_100px] ${
                    animateSweep ? 'animate-[spin_6s_linear_infinite]' : ''
                  }`}
                >
                  <path
                    d="M100 100 L100 12 A88 88 0 0 1 162 38 Z"
                    fill="url(#radarSweepGrad)"
                  />
                  <line
                    x1="100"
                    y1="100"
                    x2="100"
                    y2="14"
                    stroke="#6EE7B7"
                    strokeWidth="1.5"
                    strokeOpacity="0.85"
                  />
                </g>
              )}

              {/* Center Garden Beacon */}
              <circle cx="100" cy="100" r="4" fill="#F7F3E8" stroke="#123524" strokeWidth="1.5" />
            </svg>
          </div>

          {/* Compact Telemetry Footer inside Radar */}
          <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#1E3A2D] text-center">
            <div>
              <p className="text-[10px] uppercase tracking-wide text-[#8DB69F]">
                {isHi ? 'बारिश' : 'Rain'}
              </p>
              <p className="font-mono-tabular text-xs font-semibold text-[#F3EFE6]">
                {assessment.connected ? `${assessment.peakPrecipChance}%` : '--'}
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wide text-[#8DB69F]">
                {isHi ? 'नमी' : 'Humidity'}
              </p>
              <p className="font-mono-tabular text-xs font-semibold text-[#F3EFE6]">
                {assessment.connected ? `${assessment.humidityLevel}%` : '--'}
              </p>
            </div>
            <div>
              <p className="text-[10px] uppercase tracking-wide text-[#8DB69F]">
                {isHi ? 'हवा' : 'Wind'}
              </p>
              <p className="font-mono-tabular text-xs font-semibold text-[#F3EFE6]">
                {assessment.connected ? `${assessment.windKmh} km/h` : '--'}
              </p>
            </div>
          </div>
        </div>

        {/* Right: Real-Time Storm & Humidity Alert Cards + Timeline */}
        <div className="lg:col-span-7 flex flex-col justify-between gap-3">
          {!assessment.connected ? (
            <div className="flex-1 rounded-2xl border border-dashed border-[#CBD5BC] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-5 flex flex-col items-start justify-center gap-3">
              <div className="space-y-1">
                <p className="text-sm font-semibold text-[#123524] dark:text-[#F3EFE6]">
                  {isHi ? 'अपने बगीचे के लिए लाइव रडार चालू करें' : 'Activate live storm & humidity radar'}
                </p>
                <p className="text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                  {isHi
                    ? 'अपना शहर या GPS जोड़ते ही यह विजेट आने वाले तूफ़ान, तेज़ हवा और सूखी या अधिक नमी का अलर्ट देगा।'
                    : 'Connect your GPS or city to monitor incoming rain cells, wind gusts, dry-air dips, and high-humidity fungal risk.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onRequestGps && (
                  <button
                    type="button"
                    disabled={weatherBusy}
                    onClick={onRequestGps}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#123524] px-4 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[42px]"
                  >
                    <Compass className="w-3.5 h-3.5" />
                    <span>{isHi ? 'GPS से जोड़ें' : 'Use GPS Location'}</span>
                  </button>
                )}
                {onOpenCityPicker && (
                  <button
                    type="button"
                    onClick={onOpenCityPicker}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] px-4 py-2 text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] min-h-[42px]"
                  >
                    <span>{isHi ? 'शहर चुनें' : 'Enter City'}</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Storm Alert Card */}
                <article
                  data-testid="radar-storm-alert-card"
                  data-severity={assessment.stormAlert.severity}
                  className={`rounded-2xl border p-3.5 space-y-2 ${stormStyle.card}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${stormStyle.badge}`}
                    >
                      {assessment.stormAlert.severity === 'warning' ? (
                        <ShieldAlert className="w-3 h-3 shrink-0" />
                      ) : assessment.stormAlert.severity === 'advisory' ? (
                        <CloudRain className="w-3 h-3 shrink-0" />
                      ) : (
                        <ShieldCheck className="w-3 h-3 shrink-0" />
                      )}
                      <span>{assessment.stormAlert.badge}</span>
                    </span>
                    <span className="font-mono-tabular text-[11px] font-semibold text-[#526057] dark:text-[#C5D5CA]">
                      {assessment.stormAlert.metricLabel}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                    {assessment.stormAlert.headline}
                  </p>
                  <p className="text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                    {assessment.stormAlert.actionTip}
                  </p>
                </article>

                {/* Humidity Alert Card */}
                <article
                  data-testid="radar-humidity-alert-card"
                  data-severity={assessment.humidityAlert.severity}
                  className={`rounded-2xl border p-3.5 space-y-2 ${humidityStyle.card}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${humidityStyle.badge}`}
                    >
                      <Droplets className="w-3 h-3 shrink-0" />
                      <span>{assessment.humidityAlert.badge}</span>
                    </span>
                    <span className="font-mono-tabular text-[11px] font-semibold text-[#526057] dark:text-[#C5D5CA]">
                      {assessment.humidityAlert.metricLabel}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                    {assessment.humidityAlert.headline}
                  </p>
                  <p className="text-xs text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                    {assessment.humidityAlert.actionTip}
                  </p>
                </article>
              </div>

              {/* Upcoming Radar Pulse Strip */}
              {assessment.timeline.length > 0 && (
                <div className="rounded-2xl border border-[#DED7C6] dark:border-[#2A3830] bg-[#FAF8F3] dark:bg-[#111714] p-3 space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#526057] dark:text-[#9BB39E]">
                    <span>
                      {layer === 'storm'
                        ? isHi
                          ? 'आगामी बारिश / तूफ़ान ट्रेंड'
                          : 'Upcoming Storm & Rain Pulse'
                        : isHi
                        ? 'आगामी नमी ट्रेंड (% RH)'
                        : 'Upcoming Humidity Trend (% RH)'}
                    </span>
                    {assessment.windGustsKmh > 0 && (
                      <span className="inline-flex items-center gap-1 font-mono-tabular">
                        <Wind className="w-3 h-3" />
                        <span>
                          {isHi ? 'झोंके' : 'Gusts'} {assessment.windGustsKmh} km/h
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                    {assessment.timeline.map((slot) => {
                      const pct = layer === 'storm' ? slot.precipChance : slot.humidity;
                      const barPx = Math.max(5, Math.min(32, Math.round((pct / 100) * 32)));
                      const barFill =
                        layer === 'storm'
                          ? slot.isStormCode
                            ? 'fill-[#C26A4A]'
                            : slot.precipChance >= 45
                            ? 'fill-[#D97706]'
                            : 'fill-[#1F4E3D]'
                          : slot.humidity <= 30
                          ? 'fill-[#D97706]'
                          : slot.humidity >= 80
                          ? 'fill-[#0284C7]'
                          : 'fill-[#1F4E3D]';

                      return (
                        <div
                          key={slot.id}
                          className="rounded-xl border border-[#E4DDD0] dark:border-[#24322B] bg-white dark:bg-[#1A231E] px-2 py-2 flex flex-col items-center gap-1"
                        >
                          <span className="text-[10px] font-medium text-[#526057] dark:text-[#9BB39E]">
                            {slot.label}
                          </span>
                          <svg
                            viewBox="0 0 24 32"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                            className="w-full h-8 rounded-md bg-[#EBF0EA] dark:bg-[#111714] overflow-hidden"
                          >
                            <rect
                              x="0"
                              y={32 - barPx}
                              width="24"
                              height={barPx}
                              rx="2"
                              className={`transition-all ${barFill}`}
                            />
                          </svg>
                          <span className="font-mono-tabular text-[11px] font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                            {pct}%
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
};
