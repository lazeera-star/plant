import type { DailyWeatherForecast, WeatherCacheEntry } from '../src/types.ts';
import { sanitizeText } from './security.ts';

const ALLOWED_OPEN_METEO_HOSTS = new Set([
  'api.open-meteo.com',
  'geocoding-api.open-meteo.com',
]);

export const WEATHER_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

export function describeWmoWeatherCode(code: number): string {
  const c = Math.round(code);
  if (c === 0) return 'Clear sky';
  if (c === 1) return 'Mainly clear';
  if (c === 2) return 'Partly cloudy';
  if (c === 3) return 'Overcast';
  if (c === 45 || c === 48) return 'Foggy';
  if (c >= 51 && c <= 57) return 'Light drizzle';
  if (c >= 61 && c <= 65) return 'Rain';
  if (c === 66 || c === 67) return 'Freezing rain';
  if (c >= 71 && c <= 77) return 'Snowfall';
  if (c >= 80 && c <= 82) return 'Rain showers';
  if (c >= 85 && c <= 86) return 'Snow showers';
  if (c >= 95 && c <= 99) return 'Thunderstorm';
  return 'Variable sky';
}

export class WeatherFetchError extends Error {
  statusCode: number;
  code: string;
  constructor(message: string, statusCode = 502, code = 'WEATHER_UPSTREAM_ERROR') {
    super(message);
    this.name = 'WeatherFetchError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

async function fetchAllowlistedJson<T>(rawUrl: string): Promise<T> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:' || !ALLOWED_OPEN_METEO_HOSTS.has(parsed.hostname)) {
    throw new WeatherFetchError('Blocked non-allowlisted weather host.', 400, 'BLOCKED_HOST');
  }

  const resp = await fetch(parsed.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (resp.status === 429) {
    throw new WeatherFetchError('Open-Meteo rate limit reached. Please retry shortly.', 429, 'RATE_LIMITED');
  }
  if (!resp.ok) {
    throw new WeatherFetchError(`Weather service unavailable (HTTP ${resp.status}).`, 502, 'WEATHER_UPSTREAM_ERROR');
  }
  return (await resp.json()) as T;
}

export async function geocodeCityOpenMeteo(cityQuery: string): Promise<{
  latitude: number;
  longitude: number;
  locationLabel: string;
  timezone?: string;
}> {
  const cleanCity = sanitizeText(cityQuery, 120);
  if (!cleanCity || cleanCity.length < 2) {
    throw new WeatherFetchError('Provide a city name or valid coordinates for weather lookup.', 400, 'INVALID_LOCATION');
  }

  // Try full query first, then before comma if comma-separated (e.g. "Bengaluru, Karnataka, India")
  const primaryName = cleanCity.split(',')[0].trim() || cleanCity;
  const searchUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(primaryName)}&count=1&language=en&format=json`;
  const data = await fetchAllowlistedJson<{
    results?: Array<{
      name: string;
      admin1?: string;
      country?: string;
      latitude: number;
      longitude: number;
      timezone?: string;
    }>;
  }>(searchUrl);

  const first = data.results?.[0];
  if (!first) {
    throw new WeatherFetchError(`Could not find location "${cleanCity}" in weather directory.`, 404, 'LOCATION_NOT_FOUND');
  }

  const label = [first.name, first.admin1, first.country].filter(Boolean).join(', ').slice(0, 160);
  return {
    latitude: first.latitude,
    longitude: first.longitude,
    locationLabel: label || cleanCity,
    timezone: first.timezone,
  };
}

export type WeatherPayload = Omit<WeatherCacheEntry, 'ownerId' | 'updatedAt'>;

const serverWeatherCache = new Map<string, { payload: WeatherPayload; expiresMs: number }>();

export async function fetchOpenMeteoForecast(params: {
  lat?: number;
  lon?: number;
  city?: string;
  timezone?: string;
  forceRefresh?: boolean;
}): Promise<WeatherPayload> {
  let latitude = params.lat;
  let longitude = params.lon;
  let locationLabel = sanitizeText(params.city || '', 160);
  let resolvedTz = sanitizeText(params.timezone || 'auto', 80) || 'auto';

  const hasValidCoords =
    typeof latitude === 'number' &&
    typeof longitude === 'number' &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180;

  if (!hasValidCoords) {
    const geo = await geocodeCityOpenMeteo(locationLabel);
    latitude = geo.latitude;
    longitude = geo.longitude;
    locationLabel = geo.locationLabel;
    if (resolvedTz === 'auto' && geo.timezone) {
      resolvedTz = geo.timezone;
    }
  } else if (!locationLabel) {
    locationLabel = `${latitude!.toFixed(2)}, ${longitude!.toFixed(2)}`;
  }

  const cacheKey = `${latitude!.toFixed(2)},${longitude!.toFixed(2)}:${resolvedTz}`;
  const nowMs = Date.now();
  const cached = serverWeatherCache.get(cacheKey);
  if (!params.forceRefresh && cached && cached.expiresMs > nowMs) {
    return {
      ...cached.payload,
      locationLabel: locationLabel || cached.payload.locationLabel,
    };
  }

  const forecastUrl =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${latitude!.toFixed(4)}` +
    `&longitude=${longitude!.toFixed(4)}` +
    `&current=temperature_2m,relative_humidity_2m,precipitation_probability,precipitation,uv_index,weather_code,wind_speed_10m,wind_gusts_10m,cloud_cover` +
    `&hourly=precipitation_probability,precipitation,relative_humidity_2m,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,relative_humidity_2m_mean,precipitation_sum,precipitation_probability_max,uv_index_max` +
    `&timezone=${encodeURIComponent(resolvedTz)}` +
    `&forecast_days=7` +
    `&forecast_hours=12`;

  interface OpenMeteoForecastResponse {
    timezone?: string;
    current?: {
      temperature_2m?: number;
      relative_humidity_2m?: number;
      precipitation_probability?: number;
      precipitation?: number;
      uv_index?: number;
      weather_code?: number;
      wind_speed_10m?: number;
      wind_gusts_10m?: number;
      cloud_cover?: number;
    };
    hourly?: {
      time?: string[];
      precipitation_probability?: number[];
      precipitation?: number[];
      relative_humidity_2m?: number[];
      weather_code?: number[];
      wind_speed_10m?: number[];
    };
    daily?: {
      time?: string[];
      weather_code?: number[];
      temperature_2m_max?: number[];
      temperature_2m_min?: number[];
      relative_humidity_2m_mean?: number[];
      precipitation_sum?: number[];
      precipitation_probability_max?: number[];
      uv_index_max?: number[];
    };
  }

  const data = await fetchAllowlistedJson<OpenMeteoForecastResponse>(forecastUrl);
  const current = data.current || {};
  const hourlyRaw = data.hourly || {};
  const dailyRaw = data.daily || {};
  const times = dailyRaw.time || [];

  const daily: DailyWeatherForecast[] = times.slice(0, 7).map((date, idx) => {
    const code = Number(dailyRaw.weather_code?.[idx] ?? current.weather_code ?? 0);
    return {
      date,
      tempMaxC: Math.round(Number(dailyRaw.temperature_2m_max?.[idx] ?? current.temperature_2m ?? 24) * 10) / 10,
      tempMinC: Math.round(Number(dailyRaw.temperature_2m_min?.[idx] ?? 18) * 10) / 10,
      humidityAvg: Math.round(Number(dailyRaw.relative_humidity_2m_mean?.[idx] ?? current.relative_humidity_2m ?? 55)),
      precipitationMm: Math.round(Number(dailyRaw.precipitation_sum?.[idx] ?? 0) * 10) / 10,
      precipitationChance: Math.round(
        Number(dailyRaw.precipitation_probability_max?.[idx] ?? current.precipitation_probability ?? 0),
      ),
      uvIndexMax: Math.round(Number(dailyRaw.uv_index_max?.[idx] ?? current.uv_index ?? 0) * 10) / 10,
      weatherCode: code,
      conditionLabel: describeWmoWeatherCode(code),
    };
  });

  const hourlyTimes = Array.isArray(hourlyRaw.time) ? hourlyRaw.time.slice(0, 12) : [];
  const hourlyRadar = hourlyTimes.map((time, idx) => ({
    time,
    precipitationChance: Math.round(Number(hourlyRaw.precipitation_probability?.[idx] ?? 0)),
    precipitationMm: Math.round(Number(hourlyRaw.precipitation?.[idx] ?? 0) * 10) / 10,
    humidity: Math.round(Number(hourlyRaw.relative_humidity_2m?.[idx] ?? current.relative_humidity_2m ?? 55)),
    windKmh: Math.round(Number(hourlyRaw.wind_speed_10m?.[idx] ?? current.wind_speed_10m ?? 0) * 10) / 10,
    weatherCode: Number(hourlyRaw.weather_code?.[idx] ?? current.weather_code ?? 0),
  }));

  const currentCode = Number(current.weather_code ?? daily[0]?.weatherCode ?? 0);
  const fetchedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + WEATHER_CACHE_TTL_MS).toISOString();

  const payload: WeatherPayload = {
    locationLabel,
    latitude: latitude!,
    longitude: longitude!,
    timezone: data.timezone || (resolvedTz === 'auto' ? 'UTC' : resolvedTz),
    currentTempC: Math.round(Number(current.temperature_2m ?? daily[0]?.tempMaxC ?? 24) * 10) / 10,
    currentHumidity: Math.round(Number(current.relative_humidity_2m ?? daily[0]?.humidityAvg ?? 55)),
    currentPrecipitationChance: Math.round(
      Number(current.precipitation_probability ?? daily[0]?.precipitationChance ?? 0),
    ),
    currentUvIndex: Math.round(Number(current.uv_index ?? daily[0]?.uvIndexMax ?? 0) * 10) / 10,
    currentWeatherCode: currentCode,
    currentCondition: describeWmoWeatherCode(currentCode),
    currentWindKmh:
      typeof current.wind_speed_10m === 'number'
        ? Math.round(current.wind_speed_10m * 10) / 10
        : undefined,
    currentWindGustsKmh:
      typeof current.wind_gusts_10m === 'number'
        ? Math.round(current.wind_gusts_10m * 10) / 10
        : undefined,
    currentPrecipitationMm:
      typeof current.precipitation === 'number'
        ? Math.round(current.precipitation * 10) / 10
        : daily[0]?.precipitationMm,
    currentCloudCover:
      typeof current.cloud_cover === 'number' ? Math.round(current.cloud_cover) : undefined,
    hourlyRadar: hourlyRadar.length > 0 ? hourlyRadar : undefined,
    daily,
    fetchedAt,
    expiresAt,
  };

  if (serverWeatherCache.size >= 250) {
    const firstKey = serverWeatherCache.keys().next().value;
    if (firstKey) serverWeatherCache.delete(firstKey);
  }
  serverWeatherCache.set(cacheKey, {
    payload,
    expiresMs: nowMs + WEATHER_CACHE_TTL_MS,
  });

  return payload;
}
