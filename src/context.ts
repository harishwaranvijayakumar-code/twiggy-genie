import { getIstMealWindow, isWithinOpenHoursIST } from './domain.js';
import type { City } from './types.js';

export interface WeatherInfo {
  temp_c: number;
  precipitation_mm: number;
  condition: string;
  source: 'open-meteo';
}

export interface CityContext {
  city: City;
  ist_time: string;
  meal_window: string;
  late_night_active: boolean;
  weather: WeatherInfo | null;
  suggestion: string;
}

const WEATHER_TTL_MS = 15 * 60 * 1000;
const weatherCache = new Map<string, { fetchedAt: number; data: WeatherInfo | null }>();

function decodeWmoCode(code: number): string {
  if (code === 0) return 'Clear';
  if (code >= 1 && code <= 3) return 'Partly cloudy';
  if (code >= 45 && code <= 48) return 'Misty';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'Rainy';
  if (code >= 95) return 'Thunderstorm';
  return 'Mild';
}

function formatIstTime(now: Date): string {
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  const hh = String(ist.getUTCHours()).padStart(2, '0');
  const mm = String(ist.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} IST`;
}

async function fetchWeatherCached(city: City, lat: number, lng: number, now: Date): Promise<WeatherInfo | null> {
  const cached = weatherCache.get(city);
  if (cached && now.getTime() - cached.fetchedAt < WEATHER_TTL_MS) {
    return cached.data;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1500);
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
      `&current=temperature_2m,precipitation,weather_code`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = (await res.json()) as {
      current?: { temperature_2m?: number; precipitation?: number; weather_code?: number };
    };
    const temp = json.current?.temperature_2m;
    const precip = json.current?.precipitation ?? 0;
    const code = json.current?.weather_code ?? 0;
    if (typeof temp !== 'number') throw new Error('Missing temp');
    const info: WeatherInfo = {
      temp_c: Math.round(temp * 10) / 10,
      precipitation_mm: Math.round(precip * 10) / 10,
      condition: decodeWmoCode(code),
      source: 'open-meteo',
    };
    weatherCache.set(city, { fetchedAt: now.getTime(), data: info });
    return info;
  } catch {
    weatherCache.set(city, { fetchedAt: now.getTime(), data: null });
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function buildSuggestion(mealWindow: string, weather: WeatherInfo | null, lateNightActive: boolean): string {
  if (weather && (weather.precipitation_mm > 0.2 || weather.condition === 'Rainy' || weather.condition === 'Thunderstorm')) {
    return `Rainy weather (${weather.temp_c}°C) — hot Street Food, Biryani, or South Indian dishes hit best right now.`;
  }
  if (lateNightActive && mealWindow === 'Late Night') {
    return 'Late-night craving? Check the 18:00-02:00 kitchens currently open in Hyderabad, Mumbai, and Chennai.';
  }
  if (mealWindow === 'Breakfast') return 'Morning rush — quick South Indian tiffins keep ETA tight.';
  if (mealWindow === 'Lunch') return 'Lunch window — filter by max total and ETA for fast combos.';
  if (mealWindow === 'Snacks') return 'Evening chai time — Street Food, Chaat, and Desserts pair well.';
  if (weather && weather.temp_c >= 31) {
    return `Warm ${weather.temp_c}°C evening — try light Healthy bowls or cool Desserts.`;
  }
  return 'Dinner hours — all regular kitchens plus 18:00-02:00 late-night spots are live.';
}

export async function getCityContext(
  city: City,
  lat: number,
  lng: number,
  now: Date,
  weatherEnabled: boolean,
): Promise<CityContext> {
  const meal_window = getIstMealWindow(now);
  const late_night_active = isWithinOpenHoursIST('18:00-02:00', now);
  const weather = weatherEnabled ? await fetchWeatherCached(city, lat, lng, now) : null;
  return {
    city,
    ist_time: formatIstTime(now),
    meal_window,
    late_night_active,
    weather,
    suggestion: buildSuggestion(meal_window, weather, late_night_active),
  };
}