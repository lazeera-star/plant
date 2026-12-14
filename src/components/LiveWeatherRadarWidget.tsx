import React, { useMemo, useState } from 'react';
import {
  CloudLightning,
  CloudRain,
  Compass,
  Droplets,
  Pause,
  Play,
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

function severityTextTone(severity: RadarAlertSeverity): string {
  if (severity === 'warning') {
    return 'text-[#B24A2B] dark:text-[#FCA5A5]';
  }
  if (severity === 'advisory') {
    return 'text-[#B45309] dark:text-[#FCD34D]';
  }
  return 'text-[#1F6E4A] dark:text-[#86EFAC]';
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

function buildSmoothAreaPath(points: { x: number; y: number }[], baselineY: number): {
  linePath: string;
  areaPath: string;
} {
  if (points.length === 0) return { linePath: '', areaPath: '' };
  if (points.length === 1) {
    const p = points[0];
    return {
      linePath: `M ${p.x} ${p.y}`,
      areaPath: `M ${p.x} ${baselineY} L ${p.x} ${p.y} L ${p.x} ${baselineY} Z`,
    };
  }

  let linePath = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const midX = ((p0.x + p1.x) / 2).toFixed(1);
    linePath += ` C ${midX} ${p0.y.toFixed(1)}, ${midX} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }

  const last = points[points.length - 1];
  const first = points[0];
  const areaPath = `${linePath} L ${last.x.toFixed(1)} ${baselineY} L ${first.x.toFixed(1)} ${baselineY} Z`;
  return { linePath, areaPath };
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

  const animateSweep = sweepActive && !reduceMotion && assessment.connected;

  // Organic atmospheric storm front geometry derived from location + intensity
  const stormFronts = useMemo(() => {
    if (!assessment.connected) return [];
    const lat = Number(weatherCache?.latitude ?? 12.97);
    const lon = Number(weatherCache?.longitude ?? 77.59);
    const seed = Math.abs(Math.round((lat * 23 + lon * 37) % 360));
    const intensity = assessment.stormIntensity;
    const shiftX = ((seed % 44) - 22) * 0.7;
    const shiftY = (((seed * 3) % 32) - 16) * 0.6;

    const layers: Array<{
      id: string;
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      rot: number;
      fill: string;
      opacity: number;
    }> = [];

    // Outer moisture envelope
    if (intensity >= 12) {
      layers.push({
        id: 'outer-band',
        cx: 176 + shiftX,
        cy: 96 + shiftY,
        rx: intensity >= 65 ? 92 : intensity >= 38 ? 68 : 44,
        ry: intensity >= 65 ? 52 : intensity >= 38 ? 38 : 24,
        rot: -18 + (seed % 28),
        fill: '#38BDF8',
        opacity: intensity >= 65 ? 0.34 : intensity >= 38 ? 0.28 : 0.16,
      });
    }

    // Secondary trailing rain band
    if (intensity >= 34) {
      layers.push({
        id: 'rain-band',
        cx: 148 + shiftX * 0.65,
        cy: 112 - shiftY * 0.5,
        rx: intensity >= 65 ? 62 : 42,
        ry: intensity >= 65 ? 36 : 24,
        rot: 14 - (seed % 22),
        fill: '#0EA5E9',
        opacity: intensity >= 65 ? 0.44 : 0.34,
      });
    }

    // Heavy convective rain core
    if (intensity >= 55) {
      layers.push({
        id: 'convective-core',
        cx: 170 + shiftX * 0.45,
        cy: 98 + shiftY * 0.4,
        rx: intensity >= 78 ? 40 : 28,
        ry: intensity >= 78 ? 24 : 17,
        rot: -10,
        fill: '#F59E0B',
        opacity: 0.56,
      });
    }

    // Severe storm nucleus
    if (assessment.stormAlert.severity === 'warning') {
      layers.push({
        id: 'storm-nucleus',
        cx: 168 + shiftX * 0.35,
        cy: 97 + shiftY * 0.3,
        rx: 20,
        ry: 13,
        rot: -8,
        fill: '#EF4444',
        opacity: 0.68,
      });
    }

    return layers;
  }, [
    assessment.connected,
    assessment.stormAlert.severity,
    assessment.stormIntensity,
    weatherCache?.latitude,
    weatherCache?.longitude,
  ]);

  // Precision 240-degree hygrometer arc calculations (-120° to +120°)
  const hygrometer = useMemo(() => {
    const cx = 170;
    const cy = 114;
    const r = 74;
    const pct = Math.max(0, Math.min(100, assessment.humidityLevel));
    const startAngle = -120;
    const endAngle = 120;
    const valueAngle = startAngle + (pct / 100) * (endAngle - startAngle);

    const dryEndAngle = startAngle + 0.3 * 240; // 30%
    const optEndAngle = startAngle + 0.8 * 240; // 80%

    const activeTone =
      pct <= 30
        ? { stroke: '#D97706', dot: '#B45309', labelEn: 'Dry Air', labelHi: 'शुष्क हवा' }
        : pct >= 80
        ? { stroke: '#0284C7', dot: '#0369A1', labelEn: 'High Moisture', labelHi: 'उच्च नमी' }
        : { stroke: '#1F6E4A', dot: '#123524', labelEn: 'Optimal Zone', labelHi: 'आदर्श नमी' };

    const markerPos = polarToCartesian(cx, cy, r, valueAngle);
    const ticks = [0, 30, 55, 80, 100].map((v) => {
      const a = startAngle + (v / 100) * 240;
      const inner = polarToCartesian(cx, cy, r - 10, a);
      const outer = polarToCartesian(cx, cy, r - 4, a);
      const labelPos = polarToCartesian(cx, cy, r + 15, a);
      return { v, inner, outer, labelPos };
    });

    return {
      cx,
      cy,
      r,
      pct,
      activeTone,
      markerPos,
      ticks,
      dryArc: describeArc(cx, cy, r, startAngle, dryEndAngle - 2),
      optimalArc: describeArc(cx, cy, r, dryEndAngle + 2, optEndAngle - 2),
      humidArc: describeArc(cx, cy, r, optEndAngle + 2, endAngle),
      activeArc: pct > 0 ? describeArc(cx, cy, r, startAngle, Math.max(startAngle + 2, valueAngle)) : '',
    };
  }, [assessment.humidityLevel]);

  // Smooth sparkline points aligned dead-center over the 6 forecast columns
  const sparkline = useMemo(() => {
    const slots = assessment.timeline;
    if (slots.length === 0) return null;
    const width = 600;
    const topPad = 8;
    const bottomY = 52;
    const colWidth = width / slots.length;

    const points = slots.map((slot, idx) => {
      const value = layer === 'storm' ? slot.precipChance : slot.humidity;
      const clamped = Math.max(0, Math.min(100, value));
      const x = (idx + 0.5) * colWidth;
      const y = bottomY - (clamped / 100) * (bottomY - topPad);
      return { x, y, value: clamped, slot };
    });

    const { linePath, areaPath } = buildSmoothAreaPath(points, bottomY);
    const comfortTopY = bottomY - 0.78 * (bottomY - topPad);
    const comfortBottomY = bottomY - 0.32 * (bottomY - topPad);

    return {
      width,
      bottomY,
      points,
      linePath,
      areaPath,
      comfortTopY,
      comfortHeight: comfortBottomY - comfortTopY,
    };
  }, [assessment.timeline, layer]);

  const stormStrokeColor =
    assessment.stormAlert.severity === 'warning'
      ? '#C26A4A'
      : assessment.stormAlert.severity === 'advisory'
      ? '#0284C7'
      : '#1F6E4A';

  const humidityStrokeColor =
    assessment.humidityLevel <= 30
      ? '#D97706'
      : assessment.humidityLevel >= 80
      ? '#0284C7'
      : '#1F6E4A';

  const activeSparkColor = layer === 'storm' ? stormStrokeColor : humidityStrokeColor;

  return (
    <section
      data-testid="live-weather-radar-widget"
      aria-label={isHi ? 'लाइव मौसम रडार और तूफ़ान अलर्ट' : 'Live Weather Radar & Storm Alerts'}
      className="rounded-3xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#1A231E] overflow-hidden"
    >
      {/* Top Header Band */}
      <div className="px-5 py-4 sm:px-6 sm:py-5 border-b border-[#EAE4D7] dark:border-[#26342C] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h2 className="font-display text-lg sm:text-xl font-semibold text-[#123524] dark:text-[#F3EFE6] leading-tight">
            {isHi ? 'लाइव मौसम रडार और नमी' : 'Weather Radar & Microclimate'}
          </h2>
          <p className="text-xs text-[#526057] dark:text-[#9BB39E] truncate">
            {weatherCache ? (
              <>
                <span>{weatherCache.locationLabel}</span>
                {updatedTimeLabel && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span>
                      {isHi ? 'अपडेट' : 'Updated'} {updatedTimeLabel}
                    </span>
                  </>
                )}
                {assessment.connected && (
                  <>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono-tabular">
                      {assessment.windKmh} km/h {isHi ? 'हवा' : 'wind'}
                    </span>
                  </>
                )}
              </>
            ) : isHi ? (
              'रियल-टाइम तूफ़ान और नमी अलर्ट के लिए स्थान जोड़ें'
            ) : (
              'Real-time storm tracking and ambient humidity guidance'
            )}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Interactive Layer Switcher */}
          <div
            role="group"
            aria-label={isHi ? 'मौसम दृश्य चुनें' : 'Select weather layer'}
            className="inline-flex items-center rounded-xl bg-[#F2EFE7] dark:bg-[#111714] p-1 border border-[#E4DDD0] dark:border-[#26342C]"
          >
            <button
              type="button"
              onClick={() => setLayer('storm')}
              aria-pressed={layer === 'storm'}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold min-h-[36px] whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
                layer === 'storm'
                  ? 'bg-white dark:bg-[#223229] text-[#123524] dark:text-[#F3EFE6] shadow-xs'
                  : 'text-[#526057] dark:text-[#9BB39E] hover:text-[#123524] dark:hover:text-[#F3EFE6]'
              }`}
            >
              <CloudLightning className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'तूफ़ान' : 'Storm'}</span>
            </button>
            <button
              type="button"
              onClick={() => setLayer('humidity')}
              aria-pressed={layer === 'humidity'}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold min-h-[36px] whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524] ${
                layer === 'humidity'
                  ? 'bg-white dark:bg-[#223229] text-[#123524] dark:text-[#F3EFE6] shadow-xs'
                  : 'text-[#526057] dark:text-[#9BB39E] hover:text-[#123524] dark:hover:text-[#F3EFE6]'
              }`}
            >
              <Droplets className="w-3.5 h-3.5 shrink-0" />
              <span>{isHi ? 'नमी' : 'Humidity'}</span>
            </button>
          </div>

          {assessment.connected && onRefreshWeather && (
            <button
              type="button"
              disabled={weatherBusy}
              onClick={() => void onRefreshWeather({ forceRefresh: true })}
              aria-label={isHi ? 'मौसम डेटा रिफ्रेश करें' : 'Refresh live weather'}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#111714] px-3 py-1.5 text-xs font-semibold text-[#123524] dark:text-[#E2ECE5] hover:bg-[#F7F3E8] dark:hover:bg-[#1F2C25] min-h-[40px] whitespace-nowrap shrink-0 disabled:opacity-60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#123524]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${weatherBusy ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">{isHi ? 'रिफ्रेश' : 'Refresh'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Split Stage: Atmospheric Visual (Left) + Editorial Alerts (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 lg:divide-x divide-y lg:divide-y-0 divide-[#EAE4D7] dark:divide-[#26342C] items-stretch">
        {/* Left: Panoramic Atmospheric Visual Stage */}
        <div className="lg:col-span-6 p-3.5 sm:p-6 flex flex-col justify-between gap-4">
          {layer === 'storm' ? (
            /* STORM ATMOSPHERIC RADAR MAP */
            <div className="relative rounded-2xl overflow-hidden border border-[#243B4E]/25 dark:border-[#2A4256] bg-gradient-to-br from-[#162638] via-[#1C3247] to-[#132231] text-[#E6F1F8]">
              {/* Subtle Top Legend + Sweep Toggle */}
              <div className="px-3 sm:px-4 pt-3.5 pb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9EB9CE]">
                <span className="font-medium">
                  {isHi ? 'वर्षा व तूफ़ान रडार मानचित्र' : 'Atmospheric Precipitation Map'}
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono-tabular">
                    {assessment.connected ? `${assessment.peakPrecipChance}% · ${assessment.peakPrecipMm} mm` : '50 km'}
                  </span>
                  {assessment.connected && !reduceMotion && (
                    <button
                      type="button"
                      onClick={() => setSweepActive((v) => !v)}
                      aria-label={
                        sweepActive
                          ? isHi
                            ? 'रडार रोकें'
                            : 'Pause radar sweep'
                          : isHi
                          ? 'रडार चलाएँ'
                          : 'Resume radar sweep'
                      }
                      className="inline-flex items-center justify-center rounded-lg bg-white/10 hover:bg-white/20 text-[#E6F1F8] w-7 h-7 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7DD3FC]"
                    >
                      {sweepActive ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    </button>
                  )}
                </div>
              </div>

              <div className="px-2 pb-2">
                <svg
                  viewBox="0 0 340 190"
                  className="w-full h-auto block"
                  role="img"
                  aria-label={`Storm map: ${assessment.stormAlert.headline}`}
                >
                  <defs>
                    <filter id="stormSoftBlur" x="-30%" y="-30%" width="160%" height="160%">
                      <feGaussianBlur stdDeviation="9" />
                    </filter>
                    <linearGradient id="skySweepArc" x1="50%" y1="50%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#7DD3FC" stopOpacity="0.28" />
                      <stop offset="100%" stopColor="#7DD3FC" stopOpacity="0" />
                    </linearGradient>
                    <clipPath id="radarViewportClip">
                      <rect x="8" y="4" width="324" height="176" rx="12" />
                    </clipPath>
                  </defs>

                  <g clipPath="url(#radarViewportClip)">
                    {/* Subtle topographic & lat/lon map grid */}
                    <path
                      d="M 8 52 Q 95 40, 175 56 T 332 48"
                      fill="none"
                      stroke="#7DD3FC"
                      strokeOpacity="0.1"
                      strokeWidth="1"
                    />
                    <path
                      d="M 8 102 Q 110 88, 185 104 T 332 96"
                      fill="none"
                      stroke="#7DD3FC"
                      strokeOpacity="0.1"
                      strokeWidth="1"
                    />
                    <path
                      d="M 8 148 Q 100 136, 190 152 T 332 142"
                      fill="none"
                      stroke="#7DD3FC"
                      strokeOpacity="0.09"
                      strokeWidth="1"
                    />
                    <line x1="92" y1="4" x2="92" y2="180" stroke="#7DD3FC" strokeOpacity="0.08" strokeWidth="1" />
                    <line x1="170" y1="4" x2="170" y2="180" stroke="#7DD3FC" strokeOpacity="0.11" strokeWidth="1" />
                    <line x1="248" y1="4" x2="248" y2="180" stroke="#7DD3FC" strokeOpacity="0.08" strokeWidth="1" />

                    {/* Concentric distance arcs around garden */}
                    <circle
                      cx="170"
                      cy="95"
                      r="74"
                      fill="none"
                      stroke="#93C5FD"
                      strokeOpacity="0.16"
                      strokeWidth="1"
                      strokeDasharray="3 4"
                    />
                    <circle
                      cx="170"
                      cy="95"
                      r="44"
                      fill="none"
                      stroke="#93C5FD"
                      strokeOpacity="0.2"
                      strokeWidth="1"
                      strokeDasharray="2 3"
                    />

                    {/* Organic multi-band storm & rain fronts */}
                    {assessment.connected && (
                      <g data-testid="radar-storm-layer" filter="url(#stormSoftBlur)">
                        {stormFronts.map((band) => (
                          <ellipse
                            key={band.id}
                            cx={band.cx}
                            cy={band.cy}
                            rx={band.rx}
                            ry={band.ry}
                            transform={`rotate(${band.rot} ${band.cx} ${band.cy})`}
                            fill={band.fill}
                            fillOpacity={band.opacity}
                          />
                        ))}
                      </g>
                    )}

                    {/* Wind streamlines */}
                    {assessment.connected && (
                      <g
                        stroke="#BAE6FD"
                        strokeOpacity={assessment.windGustsKmh >= 30 ? '0.42' : '0.22'}
                        strokeWidth="1.2"
                        fill="none"
                        strokeLinecap="round"
                      >
                        <path d="M 32 42 Q 74 34, 112 44" strokeDasharray="16 10" />
                        <path d="M 218 62 Q 262 54, 308 66" strokeDasharray="20 12" />
                        <path d="M 48 142 Q 98 134, 146 146" strokeDasharray="14 10" />
                      </g>
                    )}

                    {/* Rain streaks when active precipitation is detected */}
                    {assessment.connected && assessment.stormIntensity >= 40 && (
                      <g stroke="#E0F2FE" strokeOpacity="0.38" strokeWidth="1.1" strokeLinecap="round">
                        <line x1="128" y1="62" x2="122" y2="74" />
                        <line x1="154" y1="54" x2="148" y2="66" />
                        <line x1="186" y1="68" x2="180" y2="80" />
                        <line x1="210" y1="84" x2="204" y2="96" />
                        <line x1="142" y1="108" x2="136" y2="120" />
                        <line x1="196" y1="112" x2="190" y2="124" />
                      </g>
                    )}

                    {/* Gentle atmospheric sweep sector */}
                    {assessment.connected && (
                      <g
                        className={`[transform-origin:170px_95px] ${
                          animateSweep ? 'animate-[spin_8s_linear_infinite]' : ''
                        }`}
                      >
                        <path d="M170 95 L170 21 A74 74 0 0 1 224 44 Z" fill="url(#skySweepArc)" />
                        <line
                          x1="170"
                          y1="95"
                          x2="170"
                          y2="21"
                          stroke="#BAE6FD"
                          strokeOpacity="0.45"
                          strokeWidth="1.2"
                        />
                      </g>
                    )}

                    {/* Cardinal Bearings */}
                    <text x="170" y="16" textAnchor="middle" fill="#9EB9CE" fontSize="8" fontWeight="600">
                      N
                    </text>
                    <text x="170" y="175" textAnchor="middle" fill="#9EB9CE" fontSize="8" fontWeight="600">
                      S
                    </text>
                    <text x="20" y="98" textAnchor="middle" fill="#9EB9CE" fontSize="8" fontWeight="600">
                      W
                    </text>
                    <text x="320" y="98" textAnchor="middle" fill="#9EB9CE" fontSize="8" fontWeight="600">
                      E
                    </text>

                    {/* Garden Location Beacon */}
                    <circle cx="170" cy="95" r="10" fill="#7DD3FC" fillOpacity="0.16" />
                    <circle cx="170" cy="95" r="4.2" fill="#F8FAFC" stroke="#0F172A" strokeWidth="1.5" />
                  </g>
                </svg>
              </div>

              {/* Clean Reflectivity Legend Footer */}
              <div className="px-4 py-2.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#B3CADB]">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-1.5 rounded-xs bg-[#38BDF8]" aria-hidden="true" />
                    <span>{isHi ? 'हल्की बारिश' : 'Light'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-1.5 rounded-xs bg-[#F59E0B]" aria-hidden="true" />
                    <span>{isHi ? 'तेज़' : 'Heavy'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-1.5 rounded-xs bg-[#EF4444]" aria-hidden="true" />
                    <span>{isHi ? 'तूफ़ान' : 'Storm'}</span>
                  </span>
                </div>
                <span className="font-mono-tabular">
                  {assessment.connected && assessment.windGustsKmh > 0
                    ? `${isHi ? 'झोंके' : 'Gusts'} ${assessment.windGustsKmh} km/h`
                    : weatherCache
                    ? `${Number(weatherCache.latitude).toFixed(2)}°, ${Number(weatherCache.longitude).toFixed(2)}°`
                    : '--'}
                </span>
              </div>
            </div>
          ) : (
            /* HUMIDITY BOTANICAL HYGROMETER STAGE */
            <div className="relative rounded-2xl overflow-hidden border border-[#D4DFD3] dark:border-[#273930] bg-gradient-to-b from-[#F5F8F4] to-[#E9F1EA] dark:from-[#13201A] dark:to-[#182921] text-[#123524] dark:text-[#ECF3EE]">
              <div className="px-3 sm:px-4 pt-3.5 pb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#526057] dark:text-[#9BB39E]">
                <span className="font-medium">
                  {isHi ? 'पौधों के लिए सापेक्ष नमी मीटर' : 'Botanical Air Hygrometer'}
                </span>
                <span className="font-mono-tabular">
                  {isHi ? 'आदर्श: 35–75% RH' : 'Ideal: 35–75% RH'}
                </span>
              </div>

              <div className="px-2 pb-2">
                <svg
                  viewBox="0 0 340 190"
                  className="w-full h-auto block"
                  role="img"
                  aria-label={`Humidity hygrometer: ${assessment.humidityAlert.headline}`}
                >
                  <defs>
                    <linearGradient id="vaporWaveGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                      <stop
                        offset="0%"
                        stopColor={hygrometer.activeTone.stroke}
                        stopOpacity={assessment.humidityLevel >= 80 ? '0.18' : '0.1'}
                      />
                      <stop offset="100%" stopColor={hygrometer.activeTone.stroke} stopOpacity="0" />
                    </linearGradient>
                  </defs>

                  {/* Soft organic vapor horizon waves */}
                  <path
                    d="M 10 162 Q 90 144, 170 158 T 330 150 L 330 186 L 10 186 Z"
                    fill="url(#vaporWaveGrad)"
                  />
                  <path
                    d="M 10 172 Q 105 158, 195 168 T 330 162 L 330 186 L 10 186 Z"
                    fill="url(#vaporWaveGrad)"
                  />

                  <g data-testid="radar-humidity-layer">
                    {/* Three semantic zone arcs (Dry / Optimal / High Moisture) */}
                    <path
                      d={hygrometer.dryArc}
                      fill="none"
                      stroke="#D97706"
                      strokeOpacity="0.28"
                      strokeWidth="10"
                      strokeLinecap="round"
                    />
                    <path
                      d={hygrometer.optimalArc}
                      fill="none"
                      stroke="#1F6E4A"
                      strokeOpacity="0.24"
                      strokeWidth="10"
                      strokeLinecap="round"
                    />
                    <path
                      d={hygrometer.humidArc}
                      fill="none"
                      stroke="#0284C7"
                      strokeOpacity="0.28"
                      strokeWidth="10"
                      strokeLinecap="round"
                    />

                    {/* Active humidity progress arc */}
                    {assessment.connected && hygrometer.activeArc && (
                      <path
                        d={hygrometer.activeArc}
                        fill="none"
                        stroke={hygrometer.activeTone.stroke}
                        strokeWidth="10"
                        strokeLinecap="round"
                      />
                    )}

                    {/* Scale ticks & numeric labels */}
                    {hygrometer.ticks.map((t) => (
                      <g key={t.v}>
                        <line
                          x1={t.inner.x}
                          y1={t.inner.y}
                          x2={t.outer.x}
                          y2={t.outer.y}
                          stroke="currentColor"
                          strokeOpacity="0.32"
                          strokeWidth="1.2"
                          strokeLinecap="round"
                        />
                        <text
                          x={t.labelPos.x}
                          y={t.labelPos.y + 3}
                          textAnchor="middle"
                          fill="currentColor"
                          fillOpacity="0.58"
                          fontSize="9"
                          className="font-mono-tabular"
                        >
                          {t.v}%
                        </text>
                      </g>
                    ))}

                    {/* Current reading dial marker */}
                    {assessment.connected && (
                      <g>
                        <circle
                          cx={hygrometer.markerPos.x}
                          cy={hygrometer.markerPos.y}
                          r="7.5"
                          fill="#FFFFFF"
                          stroke={hygrometer.activeTone.stroke}
                          strokeWidth="3"
                        />
                      </g>
                    )}

                    {/* Center Numeric Readout */}
                    <text
                      x={hygrometer.cx}
                      y={hygrometer.cy - 2}
                      textAnchor="middle"
                      fill="currentColor"
                      fontSize="34"
                      fontWeight="600"
                      className="font-mono-tabular"
                    >
                      {assessment.connected ? `${hygrometer.pct}%` : '--'}
                    </text>
                    <text
                      x={hygrometer.cx}
                      y={hygrometer.cy + 18}
                      textAnchor="middle"
                      fill={assessment.connected ? hygrometer.activeTone.stroke : 'currentColor'}
                      fillOpacity={assessment.connected ? '1' : '0.6'}
                      fontSize="11"
                      fontWeight="600"
                    >
                      {assessment.connected
                        ? isHi
                          ? hygrometer.activeTone.labelHi
                          : hygrometer.activeTone.labelEn
                        : isHi
                        ? 'मौसम जोड़ें'
                        : 'Awaiting location'}
                    </text>
                    <text
                      x={hygrometer.cx}
                      y={hygrometer.cy + 34}
                      textAnchor="middle"
                      fill="currentColor"
                      fillOpacity="0.55"
                      fontSize="9.5"
                    >
                      {isHi ? 'सापेक्ष नमी (RH)' : 'Relative Humidity'}
                    </text>
                  </g>
                </svg>
              </div>

              {/* Clean Zone Legend Footer */}
              <div className="px-4 py-2.5 border-t border-[#D4DFD3]/70 dark:border-[#273930] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#526057] dark:text-[#9BB39E]">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-1.5 rounded-xs bg-[#D97706]" aria-hidden="true" />
                    <span>{isHi ? 'शुष्क ≤30%' : 'Dry ≤30%'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-1.5 rounded-xs bg-[#1F6E4A]" aria-hidden="true" />
                    <span>{isHi ? 'आदर्श' : 'Optimal'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-1.5 rounded-xs bg-[#0284C7]" aria-hidden="true" />
                    <span>{isHi ? 'अधिक ≥80%' : 'Humid ≥80%'}</span>
                  </span>
                </div>
                <span className="font-mono-tabular">
                  {assessment.connected ? `${assessment.humidityLevel}% RH` : '--'}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Right: Clean Editorial Storm & Humidity Alerts (Zero Nested Box Clutter) */}
        <div className="lg:col-span-6 flex flex-col justify-between">
          {!assessment.connected ? (
            <div className="flex-1 p-5 sm:p-6 flex flex-col items-start justify-center gap-4">
              <div className="space-y-1.5 max-w-md">
                <h3 className="font-display text-base font-semibold text-[#123524] dark:text-[#F3EFE6]">
                  {isHi ? 'अपने बगीचे के लिए लाइव रडार चालू करें' : 'Connect your garden location'}
                </h3>
                <p className="text-sm text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                  {isHi
                    ? 'अपना शहर या GPS जोड़ते ही यहाँ आने वाले तूफ़ान, तेज़ हवा और हवा की नमी के रियल-टाइम अलर्ट दिखेंगे।'
                    : 'Share your GPS or city to track incoming rain fronts, gust warnings, dry-air dips, and high-humidity fungal risk.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                {onRequestGps && (
                  <button
                    type="button"
                    disabled={weatherBusy}
                    onClick={onRequestGps}
                    className="inline-flex items-center gap-2 rounded-xl bg-[#123524] px-4 py-2 text-xs font-semibold text-[#F7F3E8] hover:bg-[#1B4A33] min-h-[42px] whitespace-nowrap transition-colors"
                  >
                    <Compass className="w-3.5 h-3.5" />
                    <span>{isHi ? 'GPS से जोड़ें' : 'Use GPS Location'}</span>
                  </button>
                )}
                {onOpenCityPicker && (
                  <button
                    type="button"
                    onClick={onOpenCityPicker}
                    className="inline-flex items-center gap-2 rounded-xl border border-[#DED7C6] dark:border-[#2A3830] bg-white dark:bg-[#111714] px-4 py-2 text-xs font-semibold text-[#123524] dark:text-[#F3EFE6] hover:bg-[#F7F3E8] dark:hover:bg-[#1F2C25] min-h-[42px] whitespace-nowrap transition-colors"
                  >
                    <span>{isHi ? 'शहर चुनें' : 'Enter City'}</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col divide-y divide-[#EAE4D7] dark:divide-[#26342C]">
              {/* Storm Alert Section */}
              <article
                data-testid="radar-storm-alert-card"
                data-severity={assessment.stormAlert.severity}
                role="button"
                tabIndex={0}
                onClick={() => setLayer('storm')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setLayer('storm');
                  }
                }}
                className={`p-5 sm:px-6 flex-1 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#123524] ${
                  layer === 'storm'
                    ? 'bg-[#FAF8F3] dark:bg-[#151F1A]'
                    : 'bg-transparent hover:bg-[#FAF8F3]/60 dark:hover:bg-[#151F1A]/50'
                }`}
              >
                <div className="flex items-center justify-between gap-3 mb-1.5">
                  <div
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${severityTextTone(
                      assessment.stormAlert.severity,
                    )}`}
                  >
                    {assessment.stormAlert.severity === 'warning' ? (
                      <ShieldAlert className="w-4 h-4 shrink-0" />
                    ) : assessment.stormAlert.severity === 'advisory' ? (
                      <CloudRain className="w-4 h-4 shrink-0" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                    )}
                    <span>{assessment.stormAlert.badge}</span>
                  </div>
                  <span className="font-mono-tabular text-xs font-semibold text-[#1D2923] dark:text-[#E2ECE5]">
                    {assessment.stormAlert.metricLabel}
                  </span>
                </div>
                <p className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] leading-snug">
                  {assessment.stormAlert.headline}
                </p>
                <p className="mt-1 text-xs sm:text-[13px] text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                  {assessment.stormAlert.actionTip}
                </p>
              </article>

              {/* Humidity Alert Section */}
              <article
                data-testid="radar-humidity-alert-card"
                data-severity={assessment.humidityAlert.severity}
                role="button"
                tabIndex={0}
                onClick={() => setLayer('humidity')}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setLayer('humidity');
                  }
                }}
                className={`p-5 sm:px-6 flex-1 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#123524] ${
                  layer === 'humidity'
                    ? 'bg-[#FAF8F3] dark:bg-[#151F1A]'
                    : 'bg-transparent hover:bg-[#FAF8F3]/60 dark:hover:bg-[#151F1A]/50'
                }`}
              >
                <div className="flex items-center justify-between gap-3 mb-1.5">
                  <div
                    className={`inline-flex items-center gap-1.5 text-xs font-semibold ${severityTextTone(
                      assessment.humidityAlert.severity,
                    )}`}
                  >
                    <Droplets className="w-4 h-4 shrink-0" />
                    <span>{assessment.humidityAlert.badge}</span>
                  </div>
                  <span className="font-mono-tabular text-xs font-semibold text-[#1D2923] dark:text-[#E2ECE5]">
                    {assessment.humidityAlert.metricLabel}
                  </span>
                </div>
                <p className="text-sm font-semibold text-[#1D2923] dark:text-[#F3EFE6] leading-snug">
                  {assessment.humidityAlert.headline}
                </p>
                <p className="mt-1 text-xs sm:text-[13px] text-[#526057] dark:text-[#B9C5BD] leading-relaxed">
                  {assessment.humidityAlert.actionTip}
                </p>
              </article>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Smooth Area Forecast Band */}
      {assessment.connected && sparkline && (
        <div className="px-5 py-4 sm:px-6 border-t border-[#EAE4D7] dark:border-[#26342C] bg-[#FAF8F3]/65 dark:bg-[#141D18] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#526057] dark:text-[#9BB39E]">
            <span className="font-medium text-[#1D2923] dark:text-[#E2ECE5]">
              {layer === 'storm'
                ? isHi
                  ? 'आगामी बारिश की संभावना'
                  : 'Upcoming precipitation outlook'
                : isHi
                ? 'आगामी सापेक्ष नमी (% RH)'
                : 'Upcoming relative humidity (% RH)'}
            </span>
            {assessment.windGustsKmh > 0 && (
              <span className="inline-flex items-center gap-1.5 font-mono-tabular text-xs">
                <Wind className="w-3.5 h-3.5" />
                <span>
                  {isHi ? 'अधिकतम झोंके' : 'Peak gusts'} {assessment.windGustsKmh} km/h
                </span>
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            <svg
              viewBox={`0 0 ${sparkline.width} 56`}
              preserveAspectRatio="none"
              aria-hidden="true"
              className="w-full h-12 overflow-visible block"
            >
              <defs>
                <linearGradient id="radarForecastArea" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor={activeSparkColor} stopOpacity="0.24" />
                  <stop offset="100%" stopColor={activeSparkColor} stopOpacity="0.02" />
                </linearGradient>
              </defs>

              {/* Shaded optimal humidity comfort band when in Humidity mode */}
              {layer === 'humidity' && (
                <rect
                  x="0"
                  y={sparkline.comfortTopY}
                  width={sparkline.width}
                  height={sparkline.comfortHeight}
                  fill="#1F6E4A"
                  fillOpacity="0.08"
                  rx="4"
                />
              )}

              <path d={sparkline.areaPath} fill="url(#radarForecastArea)" />
              <path
                d={sparkline.linePath}
                fill="none"
                stroke={activeSparkColor}
                strokeWidth="2"
                vectorEffect="non-scaling-stroke"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {sparkline.points.map((pt) => (
                <line
                  key={pt.slot.id}
                  x1={pt.x}
                  y1={pt.y}
                  x2={pt.x}
                  y2={sparkline.bottomY}
                  stroke={activeSparkColor}
                  strokeOpacity="0.22"
                  strokeWidth="1"
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray="2 2"
                />
              ))}
            </svg>

            <div className="grid grid-cols-6 gap-1 text-center">
              {sparkline.points.map((pt) => (
                <div key={pt.slot.id} className="space-y-0.5 min-w-0">
                  <div className="font-mono-tabular text-[10px] sm:text-xs font-semibold text-[#1D2923] dark:text-[#F3EFE6]">
                    {pt.value}%
                  </div>
                  <div className="text-[10px] sm:text-[11px] text-[#526057] dark:text-[#9BB39E] truncate">
                    {pt.slot.label}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
