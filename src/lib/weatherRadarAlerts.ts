import type { Plant, SupportedLanguage, WeatherCacheEntry } from '../types';

export type RadarAlertSeverity = 'calm' | 'advisory' | 'warning';

export interface RadarAlertItem {
  kind: 'storm' | 'humidity';
  severity: RadarAlertSeverity;
  badge: string;
  headline: string;
  actionTip: string;
  metricLabel: string;
  affectedCount: number;
}

export interface RadarTimelineSlot {
  id: string;
  label: string;
  precipChance: number;
  precipMm: number;
  humidity: number;
  windKmh: number;
  isStormCode: boolean;
}

export interface WeatherRadarAssessment {
  connected: boolean;
  stormAlert: RadarAlertItem;
  humidityAlert: RadarAlertItem;
  stormIntensity: number; // 0..100 for radar cell rendering
  humidityLevel: number; // 0..100
  peakPrecipChance: number;
  peakPrecipMm: number;
  windKmh: number;
  windGustsKmh: number;
  timeline: RadarTimelineSlot[];
}

function isOutdoorExposedPlant(plant: Plant): boolean {
  if (plant.indoorOutdoor === 'outdoor') return true;
  const loc = (plant.confirmedLocation || '').toLowerCase();
  return /(balcony|terrace|patio|porch|garden|yard|outdoor|rooftop|veranda)/.test(loc);
}

function isHumiditySensitivePlant(plant: Plant): boolean {
  const text = `${plant.plantCategory || ''} ${plant.commonName || ''} ${plant.scientificName || ''}`.toLowerCase();
  return /(aroid|tropical|fern|palm|calathea|maranta|alocasia|monstera|anthurium|peace lily|orchid|prayer)/.test(
    text,
  );
}

function formatHourShort(isoHour: string): string {
  const match = /T(\d{2}):(\d{2})/.exec(isoHour);
  if (!match) return isoHour.slice(-5);
  const hour24 = Number(match[1]);
  const suffix = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  return `${hour12}${suffix}`;
}

function formatDayShort(dateStr: string): string {
  const parsed = new Date(`${dateStr}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return dateStr.slice(5);
  return parsed.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
}

export function isThunderstormWmoCode(code: number): boolean {
  return code >= 95 && code <= 99;
}

export function isRainWmoCode(code: number): boolean {
  return (code >= 51 && code <= 67) || (code >= 80 && code <= 82) || isThunderstormWmoCode(code);
}

export function evaluateRadarStormAndHumidityAlerts(
  weather: WeatherCacheEntry | null | undefined,
  plants: Plant[],
  language: SupportedLanguage = 'en',
): WeatherRadarAssessment {
  const isHi = language === 'hi';
  const outdoorCount = plants.filter(isOutdoorExposedPlant).length;
  const tropicalCount = plants.filter(isHumiditySensitivePlant).length;

  if (!weather) {
    return {
      connected: false,
      stormIntensity: 0,
      humidityLevel: 50,
      peakPrecipChance: 0,
      peakPrecipMm: 0,
      windKmh: 0,
      windGustsKmh: 0,
      timeline: [],
      stormAlert: {
        kind: 'storm',
        severity: 'calm',
        badge: isHi ? 'रडार ऑफ़लाइन' : 'Radar Offline',
        headline: isHi ? 'तूफ़ान और बारिश की निगरानी के लिए स्थान जोड़ें' : 'Connect location for live storm tracking',
        actionTip: isHi
          ? 'GPS या अपना शहर चुनें ताकि बारिश और तेज़ हवा का तुरंत अलर्ट मिल सके।'
          : 'Use GPS or enter your city to activate real-time storm and rain alerts.',
        metricLabel: '--',
        affectedCount: outdoorCount,
      },
      humidityAlert: {
        kind: 'humidity',
        severity: 'calm',
        badge: isHi ? 'नमी प्रतीक्षारत' : 'Humidity Standby',
        headline: isHi ? 'हवा की नमी देखने के लिए मौसम जोड़ें' : 'Connect weather to monitor air humidity',
        actionTip: isHi
          ? 'सूखी हवा या फफूंदी के जोखिम पर समय रहते पौधों की देखभाल करें।'
          : 'Track dry-air dips and high-humidity fungal risk for your indoor collection.',
        metricLabel: '--',
        affectedCount: tropicalCount,
      },
    };
  }

  const todayForecast = weather.daily?.[0];
  const hourly = Array.isArray(weather.hourlyRadar) ? weather.hourlyRadar.slice(0, 8) : [];

  const peakHourlyChance = hourly.reduce((max, h) => Math.max(max, h.precipitationChance), 0);
  const peakHourlyMm = hourly.reduce((max, h) => Math.max(max, h.precipitationMm), 0);
  const hasHourlyThunder = hourly.some((h) => isThunderstormWmoCode(h.weatherCode));
  const hasHourlyRain = hourly.some((h) => isRainWmoCode(h.weatherCode));

  const peakPrecipChance = Math.max(
    weather.currentPrecipitationChance ?? 0,
    todayForecast?.precipitationChance ?? 0,
    peakHourlyChance,
  );
  const peakPrecipMm = Math.max(
    weather.currentPrecipitationMm ?? 0,
    todayForecast?.precipitationMm ?? 0,
    peakHourlyMm,
  );
  const windKmh = Math.round(weather.currentWindKmh ?? 0);
  const windGustsKmh = Math.round(weather.currentWindGustsKmh ?? windKmh);

  const isThunderNowOrSoon =
    isThunderstormWmoCode(weather.currentWeatherCode) ||
    isThunderstormWmoCode(todayForecast?.weatherCode ?? 0) ||
    hasHourlyThunder;

  const isSevereStorm =
    isThunderNowOrSoon ||
    (peakPrecipChance >= 75 && peakPrecipMm >= 10) ||
    windGustsKmh >= 45;

  const isRainWatch =
    !isSevereStorm &&
    (isRainWmoCode(weather.currentWeatherCode) ||
      hasHourlyRain ||
      peakPrecipChance >= 50 ||
      peakPrecipMm >= 4);

  const stormIntensity = isSevereStorm
    ? Math.min(100, Math.max(78, peakPrecipChance))
    : isRainWatch
    ? Math.min(74, Math.max(42, peakPrecipChance))
    : Math.min(28, Math.max(8, Math.round(peakPrecipChance * 0.5)));

  let stormAlert: RadarAlertItem;
  if (isSevereStorm) {
    stormAlert = {
      kind: 'storm',
      severity: 'warning',
      badge: isHi ? 'तूफ़ान चेतावनी' : 'Storm Warning',
      headline: isHi
        ? `तेज़ बारिश/तूफ़ान अलर्ट (${peakPrecipChance}% · ${peakPrecipMm} mm)`
        : `Storm cell detected (${peakPrecipChance}% · ${peakPrecipMm} mm)`,
      actionTip:
        outdoorCount > 0
          ? isHi
            ? `अपने ${outdoorCount} बालकनी/बाहरी गमलों को सुरक्षित छाया में रखें और आज पानी न दें।`
            : `Shelter ${outdoorCount} outdoor/balcony ${outdoorCount === 1 ? 'plant' : 'plants'} from gusts & downpours, and skip watering.`
          : isHi
          ? 'खिड़की के पास रखे गमलों को तेज़ हवा से बचाएँ और आज बाहर पानी देने से बचें।'
          : 'Secure windowsill pots from drafts, check pot drainage, and skip outdoor watering.',
      metricLabel: `${peakPrecipChance}% · ${peakPrecipMm} mm`,
      affectedCount: outdoorCount,
    };
  } else if (isRainWatch) {
    stormAlert = {
      kind: 'storm',
      severity: 'advisory',
      badge: isHi ? 'बारिश अलर्ट' : 'Rain Watch',
      headline: isHi
        ? `बारिश की संभावना (${peakPrecipChance}% · ${peakPrecipMm} mm)`
        : `Active rain band nearby (${peakPrecipChance}% · ${peakPrecipMm} mm)`,
      actionTip:
        outdoorCount > 0
          ? isHi
            ? `${outdoorCount} बाहरी पौधों में पानी रोकें और सक्यूलेंट्स को बारिश से बचाएँ।`
            : `Pause watering for ${outdoorCount} outdoor ${outdoorCount === 1 ? 'plant' : 'plants'} and shield succulents from heavy rain.`
          : isHi
          ? 'नमी बढ़ने के कारण मिट्टी धीरे सूखेगी — पानी देने से पहले ऊपरी मिट्टी जाँचें।'
          : 'Soil will dry more slowly today — check the top 3 cm before watering.',
      metricLabel: `${peakPrecipChance}% · ${peakPrecipMm} mm`,
      affectedCount: outdoorCount,
    };
  } else {
    stormAlert = {
      kind: 'storm',
      severity: 'calm',
      badge: isHi ? 'आसमान साफ़' : 'Skies Clear',
      headline: isHi
        ? `कोई तूफ़ान नहीं (${peakPrecipChance}% बारिश संभावना)`
        : `No active storm cells (${peakPrecipChance}% rain chance)`,
      actionTip: isHi
        ? 'सामान्य दिनचर्या के अनुसार धूप और पानी की देखभाल जारी रखें।'
        : 'Calm conditions around your area — follow your regular watering routine.',
      metricLabel: `${peakPrecipChance}% · ${windKmh} km/h`,
      affectedCount: 0,
    };
  }

  const humidity = Math.max(0, Math.min(100, Math.round(weather.currentHumidity ?? 50)));
  let humidityAlert: RadarAlertItem;
  if (humidity <= 30) {
    humidityAlert = {
      kind: 'humidity',
      severity: humidity <= 22 ? 'warning' : 'advisory',
      badge: isHi ? 'शुष्क हवा अलर्ट' : 'Dry Air Alert',
      headline: isHi
        ? `कम नमी (${humidity}%) — पत्तियाँ सूख सकती हैं`
        : `Low air humidity (${humidity}%) — leaf-tip stress risk`,
      actionTip:
        tropicalCount > 0
          ? isHi
            ? `${tropicalCount} ट्रॉपिकल/इनडोर पौधों को पास रखें और पानी की ट्रे या हल्का मिस्ट दें।`
            : `Group ${tropicalCount} tropical ${tropicalCount === 1 ? 'plant' : 'plants'} near a pebble tray and lightly mist leaves.`
          : isHi
          ? 'इनडोर पौधों के पास पानी की कटोरी रखें और तेज़ एसी/हीटर की हवा से बचाएँ।'
          : 'Keep foliage away from AC/heater vents and use a pebble humidity tray.',
      metricLabel: `${humidity}% RH`,
      affectedCount: tropicalCount,
    };
  } else if (humidity >= 80) {
    humidityAlert = {
      kind: 'humidity',
      severity: humidity >= 88 ? 'warning' : 'advisory',
      badge: isHi ? 'उच्च नमी अलर्ट' : 'High Humidity Alert',
      headline: isHi
        ? `उच्च नमी (${humidity}%) — फफूंदी का जोखिम`
        : `High humidity (${humidity}%) — fungal & root-rot watch`,
      actionTip: isHi
        ? 'पत्तियों पर मिस्टिंग रोकें, हवा का प्रवाह बढ़ाएँ और मिट्टी सूखने पर ही पानी दें।'
        : 'Skip misting today, improve airflow around pots, and let soil dry longer between waterings.',
      metricLabel: `${humidity}% RH`,
      affectedCount: plants.length,
    };
  } else {
    humidityAlert = {
      kind: 'humidity',
      severity: 'calm',
      badge: isHi ? 'संतुलित नमी' : 'Optimal Humidity',
      headline: isHi
        ? `आदर्श नमी स्तर (${humidity}% RH)`
        : `Comfortable botanical humidity (${humidity}% RH)`,
      actionTip: isHi
        ? 'इनडोर और ट्रॉपिकल पौधों के लिए हवा की नमी संतुलित है।'
        : 'Ambient humidity sits in the healthy comfort zone for most houseplants.',
      metricLabel: `${humidity}% RH`,
      affectedCount: 0,
    };
  }

  const timeline: RadarTimelineSlot[] =
    hourly.length > 0
      ? hourly.slice(0, 6).map((h, idx) => ({
          id: `h-${idx}-${h.time}`,
          label: idx === 0 ? (isHi ? 'अभी' : 'Now') : formatHourShort(h.time),
          precipChance: h.precipitationChance,
          precipMm: h.precipitationMm,
          humidity: h.humidity,
          windKmh: h.windKmh,
          isStormCode: isThunderstormWmoCode(h.weatherCode) || h.precipitationChance >= 65,
        }))
      : (weather.daily || []).slice(0, 6).map((d, idx) => ({
          id: `d-${idx}-${d.date}`,
          label: idx === 0 ? (isHi ? 'आज' : 'Today') : formatDayShort(d.date),
          precipChance: d.precipitationChance,
          precipMm: d.precipitationMm,
          humidity: d.humidityAvg,
          windKmh,
          isStormCode: isThunderstormWmoCode(d.weatherCode) || d.precipitationChance >= 65,
        }));

  return {
    connected: true,
    stormAlert,
    humidityAlert,
    stormIntensity,
    humidityLevel: humidity,
    peakPrecipChance,
    peakPrecipMm,
    windKmh,
    windGustsKmh,
    timeline,
  };
}
