import { inferPlantTypeCategory, type PlantTypeCategoryId } from './catalogCategories.ts';
import { computeSnooze1hDateAndTime } from './offlineSync.ts';
import {
  addDays,
  formatLocalDate,
  formatTimeInTimezone,
  getAvailableSlotsForDate,
  isPlantPlacedOutdoors,
  pickTimeForDateWithPreference,
} from './scheduler.ts';
import { formatTime12h } from './timeFormat.ts';
import type {
  DailyWeatherForecast,
  Plant,
  PlantCareProfile,
  SupportedLanguage,
  TaskType,
  UserSchedule,
  WeatherCacheEntry,
} from '../types.ts';

export type RoomExposureId =
  | 'balcony_outdoor'
  | 'bathroom'
  | 'kitchen'
  | 'hallway'
  | 'bedroom'
  | 'living_room';

export interface RoomExposureProfile {
  id: RoomExposureId;
  labelEn: string;
  labelHi: string;
  isOutdoor: boolean;
  naturallyHumid: boolean;
  lowLightSlowerDrying: boolean;
}

export interface SmartWeatherAdjustment {
  action: 'none' | 'skipped' | 'delayed' | 'advanced' | 'extended';
  originalDate: string;
  adjustedDate: string;
  reason: string;
  reasonHi: string;
  weatherSummary?: string;
  roomExposure: RoomExposureProfile;
  category: Exclude<PlantTypeCategoryId, 'all'>;
}

export interface SnoozePresetOption {
  id: '1h' | 'tonight' | 'tomorrow_morning';
  labelEn: string;
  labelHi: string;
  scheduledDate: string;
  recommendedTime: string; // HH:MM internal
  formattedTime12h: string;
}

export function inferRoomExposure(
  confirmedLocation?: string | null,
  indoorOutdoor?: Plant['indoorOutdoor'],
): RoomExposureProfile {
  const loc = String(confirmedLocation || '').toLowerCase();
  if (
    indoorOutdoor === 'outdoor' ||
    /balcony|terrace|patio|garden|outdoor|yard|deck|roof|porch/.test(loc)
  ) {
    return {
      id: 'balcony_outdoor',
      labelEn: 'Balcony / Outdoor',
      labelHi: 'बालकनी / बाहर',
      isOutdoor: true,
      naturallyHumid: false,
      lowLightSlowerDrying: false,
    };
  }
  if (/bath|washroom|shower/.test(loc)) {
    return {
      id: 'bathroom',
      labelEn: 'Bathroom',
      labelHi: 'बाथरूम',
      isOutdoor: false,
      naturallyHumid: true,
      lowLightSlowerDrying: false,
    };
  }
  if (/kitchen|pantry/.test(loc)) {
    return {
      id: 'kitchen',
      labelEn: 'Kitchen',
      labelHi: 'रसोई',
      isOutdoor: false,
      naturallyHumid: false,
      lowLightSlowerDrying: false,
    };
  }
  if (/hall|corridor|entry|foyer|low-light|corner/.test(loc)) {
    return {
      id: 'hallway',
      labelEn: 'Hallway / Low Light',
      labelHi: 'हॉलवे / हल्की रोशनी',
      isOutdoor: false,
      naturallyHumid: false,
      lowLightSlowerDrying: true,
    };
  }
  if (/bed/.test(loc)) {
    return {
      id: 'bedroom',
      labelEn: 'Bedroom',
      labelHi: 'बेडरूम',
      isOutdoor: false,
      naturallyHumid: false,
      lowLightSlowerDrying: false,
    };
  }
  return {
    id: 'living_room',
    labelEn: 'Living room',
    labelHi: 'लिविंग रूम',
    isOutdoor: false,
    naturallyHumid: false,
    lowLightSlowerDrying: false,
  };
}

export function inferSmartPlantCategory(
  plant: Pick<Plant, 'commonName' | 'scientificName' | 'plantCategory' | 'notes'>,
  careSummary = '',
): Exclude<PlantTypeCategoryId, 'all'> {
  if (plant.plantCategory) {
    const raw = plant.plantCategory.toLowerCase();
    if (raw.includes('fruit')) return 'fruits';
    if (raw.includes('veg')) return 'vegetables';
    if (raw.includes('flower')) return 'flowers';
    if (raw.includes('herb')) return 'herbs';
    if (raw.includes('succulent') || raw.includes('cact')) return 'succulents_cacti';
  }
  const base = inferPlantTypeCategory({
    commonName: plant.commonName,
    scientificName: plant.scientificName,
    category: plant.plantCategory || '',
    careSummary: `${careSummary} ${plant.notes || ''}`,
  });
  if (base !== 'indoor_foliage') return base;

  const text = `${plant.commonName} ${plant.scientificName} ${plant.notes || ''} ${careSummary}`.toLowerCase();
  if (/\b(succulent|cactus|cacti|aloe|jade|echeveria|haworthia|crassula|opuntia|agave|sedum|kalanchoe)\b/.test(text)) {
    return 'succulents_cacti';
  }
  if (/\b(rose|hibiscus|marigold|jasmine|mogra|bougainvillea|orchid|geranium|petunia|sunflower|daisy|tulip|zinnia|lavender)\b/.test(text)) {
    return 'flowers';
  }
  return base;
}

function categoryFriendlyLabel(
  cat: Exclude<PlantTypeCategoryId, 'all'>,
  lang: SupportedLanguage,
): string {
  const isHi = lang === 'hi';
  switch (cat) {
    case 'fruits':
      return isHi ? 'फलों वाला पौधा' : 'fruit plant';
    case 'vegetables':
      return isHi ? 'सब्ज़ी का पौधा' : 'vegetable plant';
    case 'flowers':
      return isHi ? 'फूलों वाला पौधा' : 'flowering plant';
    case 'herbs':
      return isHi ? 'हर्ब पौधा' : 'herb plant';
    case 'succulents_cacti':
      return isHi ? 'सक्युलेंट/कैक्टस' : 'succulent/cactus';
    default:
      return isHi ? 'इंडोर पौधा' : 'indoor plant';
  }
}

export function evaluateSmartWateringAdjustment(params: {
  plant: Plant;
  profile?: PlantCareProfile;
  targetDate: string;
  todayStr: string;
  safeForwardDays?: number;
  weatherDaily?: DailyWeatherForecast[];
}): SmartWeatherAdjustment {
  const { plant, profile, targetDate, todayStr, safeForwardDays = 2, weatherDaily } = params;
  const roomExposure = inferRoomExposure(plant.confirmedLocation, plant.indoorOutdoor);
  const category = inferSmartPlantCategory(plant, profile?.sunlight || '');

  if (!weatherDaily || weatherDaily.length === 0) {
    return {
      action: 'none',
      originalDate: targetDate,
      adjustedDate: targetDate,
      reason: '',
      reasonHi: '',
      roomExposure,
      category,
    };
  }

  const forecast = weatherDaily.find((d) => d.date === targetDate);
  if (!forecast) {
    return {
      action: 'none',
      originalDate: targetDate,
      adjustedDate: targetDate,
      reason: '',
      reasonHi: '',
      roomExposure,
      category,
    };
  }

  const outdoor = roomExposure.isOutdoor || isPlantPlacedOutdoors(plant);
  const summary = `${forecast.conditionLabel}, ${Math.round(forecast.tempMaxC)}°C max, ${Math.round(forecast.humidityAvg)}% RH, ${Math.round(forecast.precipitationChance)}% rain`;
  const isTodayTarget = targetDate === todayStr;
  const rainChance = Math.round(forecast.precipitationChance);
  const humidityPct = Math.round(forecast.humidityAvg);
  const tempMax = Math.round(forecast.tempMaxC);
  const roomName = plant.confirmedLocation || roomExposure.labelEn;

  // 1. Rain forecast for Balcony / Outdoor exposed pots -> delay to dry day or skip
  if (outdoor && (forecast.precipitationChance >= 60 || forecast.precipitationMm >= 4)) {
    const heavyRain = forecast.precipitationChance >= 80 || forecast.precipitationMm >= 10;
    const clearDay = !heavyRain
      ? Array.from({ length: safeForwardDays }, (_, i) => addDays(targetDate, i + 1)).find(
          (candDate) => {
            const cf = weatherDaily.find((d) => d.date === candDate);
            return cf && cf.precipitationChance < 50 && cf.precipitationMm < 3;
          },
        )
      : undefined;

    if (clearDay) {
      return {
        action: 'delayed',
        originalDate: targetDate,
        adjustedDate: clearDay,
        reason: `Delayed watering to ${clearDay}: ${rainChance}% rain expected on ${targetDate} for ${roomName}`,
        reasonHi: `बारिश की ${rainChance}% संभावना के कारण ${roomName} के पौधे को पानी ${clearDay} तक टाला गया`,
        weatherSummary: summary,
        roomExposure,
        category,
      };
    }

    return {
      action: 'skipped',
      originalDate: targetDate,
      adjustedDate: targetDate,
      reason: `Skipped watering: ${rainChance}% rain expected ${isTodayTarget ? 'today' : `on ${targetDate}`} for outdoor ${roomName}`,
      reasonHi: `आज ${rainChance}% बारिश की संभावना है — ${roomName} के गमलों को अतिरिक्त पानी से बचाया गया`,
      weatherSummary: summary,
      roomExposure,
      category,
    };
  }

  // 2. Succulents & Cacti in damp/humid/cool weather -> push back gently to protect roots
  if (
    category === 'succulents_cacti' &&
    (forecast.humidityAvg >= 72 || (forecast.tempMaxC <= 18 && forecast.humidityAvg >= 65))
  ) {
    const extendDays = forecast.humidityAvg >= 82 ? 2 : 1;
    const extendedDate = addDays(targetDate, extendDays);
    return {
      action: 'extended',
      originalDate: targetDate,
      adjustedDate: extendedDate,
      reason: `Delayed ${extendDays} day${extendDays > 1 ? 's' : ''}: cool/damp air (${humidityPct}% humidity) keeps succulent soil moist longer`,
      reasonHi: `नमी ज्यादा (${humidityPct}%) होने से सक्युलेंट की मिट्टी सूखने में समय लेगी — पानी ${extendDays} दिन आगे बढ़ाया गया`,
      weatherSummary: summary,
      roomExposure,
      category,
    };
  }

  // 3. Hot or very dry weather -> surface reminders sooner (earlier for thirsty fruits/veggies/flowers & outdoor pots)
  const thirstyCategory =
    category === 'fruits' || category === 'vegetables' || category === 'flowers';
  const heatThreshold = outdoor && thirstyCategory ? 30 : 34;
  const dryThreshold = thirstyCategory ? 34 : 28;
  const isHeatTriggered = forecast.tempMaxC >= heatThreshold;
  const isDryTriggered = forecast.humidityAvg <= dryThreshold;

  if (isHeatTriggered || isDryTriggered) {
    const advancedDate = addDays(targetDate, -1);
    const catLabelEn = categoryFriendlyLabel(category, 'en');
    const catLabelHi = categoryFriendlyLabel(category, 'hi');

    if (advancedDate >= todayStr) {
      const reason =
        forecast.tempMaxC >= 34
          ? `Advanced watering by 1 day: heatwave (${tempMax}°C) expected — ${roomName} dries faster`
          : isHeatTriggered
          ? `Moved 1 day earlier: warm sun (${tempMax}°C) dries ${catLabelEn} pots quickly`
          : `Advanced watering by 1 day: very dry air (${humidityPct}% humidity) in ${roomName}`;
      const reasonHi = isHeatTriggered
        ? `तेज़ गर्मी (${tempMax}°C) से ${roomName} में ${catLabelHi} की मिट्टी जल्दी सूखेगी — पानी 1 दिन पहले तय किया गया`
        : `सूखी हवा (${humidityPct}% नमी) के कारण ${roomName} में पानी 1 दिन पहले तय किया गया`;

      return {
        action: 'advanced',
        originalDate: targetDate,
        adjustedDate: advancedDate,
        reason,
        reasonHi,
        weatherSummary: summary,
        roomExposure,
        category,
      };
    }

    const reason =
      forecast.tempMaxC >= 34
        ? `Priority watering today: heatwave (${tempMax}°C) increases evaporation`
        : isHeatTriggered
        ? `Water sooner today: warm weather (${tempMax}°C) dries ${catLabelEn} pots in ${roomName}`
        : `Priority watering today: very dry air (${humidityPct}% humidity)`;
    const reasonHi = isHeatTriggered
      ? `आज तेज़ गर्मी (${tempMax}°C) है — ${roomName} में ${catLabelHi} को समय पर पानी दें`
      : `आज हवा सूखी (${humidityPct}% नमी) है — ${roomName} के पौधे की मिट्टी जांचें`;

    return {
      action: 'advanced',
      originalDate: targetDate,
      adjustedDate: targetDate,
      reason,
      reasonHi,
      weatherSummary: summary,
      roomExposure,
      category,
    };
  }

  // 4. Indoor high humidity, Bathroom steam, or cool/damp Hallway -> gently extend interval
  const dampIndoor =
    !outdoor &&
    (forecast.humidityAvg >= 75 ||
      (roomExposure.naturallyHumid && forecast.humidityAvg >= 68) ||
      (roomExposure.lowLightSlowerDrying && forecast.tempMaxC <= 19 && forecast.humidityAvg >= 65));

  if (dampIndoor) {
    const extendDays = forecast.humidityAvg >= 85 ? 2 : 1;
    const extendedDate = addDays(targetDate, extendDays);
    const reason = roomExposure.naturallyHumid
      ? `Extended ${roomExposure.labelEn} watering by ${extendDays} day${extendDays > 1 ? 's' : ''}: steam & high humidity (${humidityPct}%) keep soil damp`
      : `Extended indoor watering by ${extendDays} day${extendDays > 1 ? 's' : ''}: high humidity (${humidityPct}%) slows drying in ${roomName}`;
    const reasonHi = `${roomName} में अधिक नमी (${humidityPct}%) के कारण मिट्टी नम रहेगी — पानी ${extendDays} दिन आगे बढ़ाया गया`;

    return {
      action: 'extended',
      originalDate: targetDate,
      adjustedDate: extendedDate,
      reason,
      reasonHi,
      weatherSummary: summary,
      roomExposure,
      category,
    };
  }

  return {
    action: 'none',
    originalDate: targetDate,
    adjustedDate: targetDate,
    reason: '',
    reasonHi: '',
    roomExposure,
    category,
  };
}

export function getLocalizedAdjustmentReason(
  adj: { reason?: string; reasonHi?: string } | { weatherReasonEn?: string; weatherReasonHi?: string; adjustmentReason?: string },
  language: SupportedLanguage = 'en',
): string {
  if ('weatherReasonEn' in adj || 'weatherReasonHi' in adj || 'adjustmentReason' in adj) {
    if (language === 'hi' && adj.weatherReasonHi) return adj.weatherReasonHi;
    return adj.weatherReasonEn || adj.adjustmentReason || '';
  }
  if ('reason' in adj || 'reasonHi' in adj) {
    if (language === 'hi' && adj.reasonHi) return adj.reasonHi;
    return adj.reason || '';
  }
  return '';
}

export function computeSnoozePresets(params: {
  schedule?: UserSchedule | null;
  now?: Date;
  language?: SupportedLanguage;
}): SnoozePresetOption[] {
  const now = params.now || new Date();
  const tz = params.schedule?.timezone;
  const language = params.language || 'en';
  const todayStr = formatLocalDate(now, tz);
  const currentHHMM = formatTimeInTimezone(now, tz);

  // 1. 1 hour later
  const oneHour = computeSnooze1hDateAndTime(now, tz);
  const oneHour12 = formatTime12h(oneHour.recommendedTime, language);

  // 2. Tonight at 6:30 PM (or next evening slot if past 6:15 PM, or tomorrow 6:30 PM if past 9:00 PM)
  let tonightDate = todayStr;
  let tonightTime = '18:30';
  if (params.schedule) {
    const todaySlots = getAvailableSlotsForDate(params.schedule, todayStr);
    const eveSlot = todaySlots.find((s) => s.startTime >= '16:00' || s.endTime >= '18:30');
    if (eveSlot) {
      tonightTime =
        eveSlot.startTime <= '18:30' && eveSlot.endTime >= '18:40' ? '18:30' : eveSlot.startTime;
    }
  }
  if (currentHHMM >= '21:00') {
    tonightDate = addDays(todayStr, 1);
    tonightTime = '18:30';
  } else if (currentHHMM >= tonightTime) {
    tonightTime = currentHHMM < '20:00' ? '20:30' : '21:00';
  }
  const tonight12 = formatTime12h(tonightTime, language);
  const isTonightToday = tonightDate === todayStr;

  // 3. Tomorrow morning (from user's free-time slots tomorrow)
  const tomorrowStr = addDays(todayStr, 1);
  let tomorrowTime = '07:30';
  if (params.schedule) {
    const tomorrowSlots = getAvailableSlotsForDate(params.schedule, tomorrowStr);
    const morningSlot = tomorrowSlots.find((s) => s.startTime < '12:00');
    if (morningSlot) {
      tomorrowTime = morningSlot.startTime;
    } else if (tomorrowSlots[0]) {
      tomorrowTime = tomorrowSlots[0].startTime;
    }
  }
  const tomorrow12 = formatTime12h(tomorrowTime, language);

  return [
    {
      id: '1h',
      labelEn: `1 hour later (${oneHour12})`,
      labelHi: `1 घंटे बाद (${oneHour12})`,
      scheduledDate: oneHour.scheduledDate,
      recommendedTime: oneHour.recommendedTime,
      formattedTime12h: oneHour12,
    },
    {
      id: 'tonight',
      labelEn: isTonightToday ? `Tonight at ${tonight12}` : `Tomorrow eve (${tonight12})`,
      labelHi: isTonightToday ? `आज शाम ${tonight12}` : `कल शाम ${tonight12}`,
      scheduledDate: tonightDate,
      recommendedTime: tonightTime,
      formattedTime12h: tonight12,
    },
    {
      id: 'tomorrow_morning',
      labelEn: `Tomorrow morning (${tomorrow12})`,
      labelHi: `कल सुबह (${tomorrow12})`,
      scheduledDate: tomorrowStr,
      recommendedTime: tomorrowTime,
      formattedTime12h: tomorrow12,
    },
  ];
}

export function pickSmartFreeTimeSlotForTask(params: {
  schedule: UserSchedule | null;
  dateStr: string;
  taskType: TaskType;
  preferredSessionTime?: string;
  offsetSlotIdx?: number;
}): { recommendedTime: string; slotLabel: string; foundSlot: boolean } {
  const { schedule, dateStr, taskType, preferredSessionTime, offsetSlotIdx = 0 } = params;
  if (!schedule) {
    return {
      recommendedTime: taskType === 'fertilizing' ? '18:00' : '07:30',
      slotLabel: 'Morning free time',
      foundSlot: true,
    };
  }
  const picked = pickTimeForDateWithPreference({
    schedule,
    dateStr,
    durationMins: 10,
    taskType,
    preferredSessionTime,
    offsetSlotIdx,
  });
  const slots = getAvailableSlotsForDate(schedule, dateStr);
  const matched = slots.find(
    (s) => picked.time >= s.startTime && picked.time <= s.endTime,
  );
  return {
    recommendedTime: picked.time,
    slotLabel: matched?.label || (picked.foundSlot ? 'Free window' : 'Default window'),
    foundSlot: picked.foundSlot,
  };
}

export interface HeaderWeatherAlert {
  active: boolean;
  kind: 'heavy_rain' | 'extreme_heat' | 'both' | 'none';
  hasHeavyRain: boolean;
  hasExtremeHeat: boolean;
  badgeLabel: string;
  detailSummary: string;
  tip: string;
  peakTempC?: number;
  maxRainChance?: number;
  maxRainMm?: number;
}

export function evaluateHeaderWeatherAlerts(
  weatherCache: WeatherCacheEntry | null | undefined,
  language: SupportedLanguage = 'en',
): HeaderWeatherAlert {
  const isHi = language === 'hi';
  if (!weatherCache) {
    return {
      active: false,
      kind: 'none',
      hasHeavyRain: false,
      hasExtremeHeat: false,
      badgeLabel: '',
      detailSummary: '',
      tip: '',
    };
  }

  const next48h = Array.isArray(weatherCache.daily) ? weatherCache.daily.slice(0, 2) : [];
  const rainChances = [
    Number(weatherCache.currentPrecipitationChance) || 0,
    ...next48h.map((d) => Number(d.precipitationChance) || 0),
  ];
  const rainMms = next48h.map((d) => Number(d.precipitationMm) || 0);
  const temps = [
    Number(weatherCache.currentTempC) || 0,
    ...next48h.map((d) => Number(d.tempMaxC) || 0),
  ];

  const maxRainChance = Math.round(Math.max(0, ...rainChances));
  const maxRainMm = Math.round(Math.max(0, ...rainMms) * 10) / 10;
  const peakTempC = Math.round(Math.max(-50, ...temps));

  const hasHeavyRain =
    Number(weatherCache.currentPrecipitationChance) >= 70 ||
    next48h.some(
      (d) =>
        Number(d.precipitationChance) >= 70 ||
        Number(d.precipitationMm) >= 12 ||
        (Number(d.weatherCode) >= 63 && Number(d.weatherCode) <= 99),
    );

  const hasExtremeHeat =
    Number(weatherCache.currentTempC) >= 35 ||
    next48h.some((d) => Number(d.tempMaxC) >= 36);

  if (!hasHeavyRain && !hasExtremeHeat) {
    return {
      active: false,
      kind: 'none',
      hasHeavyRain: false,
      hasExtremeHeat: false,
      badgeLabel: '',
      detailSummary: '',
      tip: '',
      peakTempC,
      maxRainChance,
      maxRainMm,
    };
  }

  const kind: HeaderWeatherAlert['kind'] =
    hasHeavyRain && hasExtremeHeat ? 'both' : hasHeavyRain ? 'heavy_rain' : 'extreme_heat';

  if (kind === 'both') {
    return {
      active: true,
      kind,
      hasHeavyRain,
      hasExtremeHeat,
      badgeLabel: isHi ? 'तेज़ बारिश व लू अलर्ट' : 'Rain & Heat Alert',
      detailSummary: isHi
        ? `अगले 48 घंटों में ${peakTempC}°C गर्मी और ${maxRainChance}% बारिश (${maxRainMm} मिमी) का अनुमान है।`
        : `Forecasted ${peakTempC}°C heat and up to ${maxRainChance}% rain (${maxRainMm} mm) over the next 48h.`,
      tip: isHi
        ? 'बालकनी व बाहर रखे गमलों से पानी का निकास खुला रखें, बारिश में पानी टालें और तेज़ धूप में हल्की छाया दें।'
        : 'Skip watering balcony pots before rain, clear pot drainage holes, and shade tender leaves during peak heat.',
      peakTempC,
      maxRainChance,
      maxRainMm,
    };
  }

  if (kind === 'heavy_rain') {
    return {
      active: true,
      kind,
      hasHeavyRain,
      hasExtremeHeat,
      badgeLabel: isHi ? 'तेज़ बारिश अलर्ट' : 'Heavy Rain Alert',
      detailSummary: isHi
        ? `अगले 48 घंटों में ${maxRainChance}% तेज़ बारिश (${maxRainMm} मिमी तक) का अनुमान है।`
        : `Heavy rain forecasted (${maxRainChance}% chance${maxRainMm > 0 ? `, up to ${maxRainMm} mm` : ''}) over the next 48h.`,
      tip: isHi
        ? 'बाहर और बालकनी के गमलों को अतिरिक्त पानी न दें और नीचे की ट्रे खाली रखें ताकि जड़ें न सड़ें।'
        : 'Hold off watering outdoor & balcony pots and empty saucer trays so roots do not sit in standing water.',
      peakTempC,
      maxRainChance,
      maxRainMm,
    };
  }

  return {
    active: true,
    kind,
    hasHeavyRain,
    hasExtremeHeat,
    badgeLabel: isHi ? `तेज़ गर्मी अलर्ट · ${peakTempC}°C` : `Extreme Heat Alert · ${peakTempC}°C`,
    detailSummary: isHi
      ? `अगले 48 घंटों में तापमान ${peakTempC}°C तक पहुँचने का अनुमान है।`
      : `Extreme heat forecasted up to ${peakTempC}°C over the next 48h.`,
    tip: isHi
      ? 'सुबह या शाम को गमले की मिट्टी जल्दी जांचें और नाज़ुक पौधों को दोपहर की सीधी धूप से हटाएँ।'
      : 'Check soil moisture a day earlier in morning/evening and move delicate pots out of harsh midday sun.',
    peakTempC,
    maxRainChance,
    maxRainMm,
  };
}

