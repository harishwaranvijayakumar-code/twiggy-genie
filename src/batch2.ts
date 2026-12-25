import { getCityContext } from './context.js';
import {
  computeEta,
  computeTotals,
  detectInjectionInText,
  findAllergenConflicts,
  getDishAdvisories,
  getIstMealWindow,
  isDietAllowed,
  normalizeCity,
  sanitizeUntrustedText,
  toSafeRestaurantView,
} from './domain.js';
import type { AuthenticatedUser, CommerceService } from './service.js';
import {
  AppError,
  type City,
  type Diet,
  type Dish,
  type Restaurant,
  type SafeRestaurantView,
  type User,
} from './types.js';

export type NutritionTag =
  | 'high_protein'
  | 'low_cal'
  | 'low_carb'
  | 'high_fiber'
  | 'light_meal'
  | 'balanced'
  | 'comfort_food'
  | 'beverage_or_sweet';

export type WeatherBucket = 'RAINY' | 'HOT' | 'CHILLY' | 'HUMID' | 'PLEASANT' | 'CLEAR';

export type MealWindowBucket = 'BREAKFAST' | 'LUNCH' | 'EVENING_SNACK' | 'DINNER' | 'LATE_NIGHT';

export type NutritionSort =
  | 'protein_desc'
  | 'calories_asc'
  | 'protein_value_desc'
  | 'eta_asc'
  | 'price_asc'
  | 'rating_desc';

export type CollectionSlug =
  | 'high-protein-fuel'
  | 'under-250-budget'
  | 'rainy-day-comfort'
  | 'light-and-balanced'
  | 'express-25-min'
  | 'jain-pure-picks'
  | 'late-night-cravings'
  | 'crowd-pleasers-top-rated';

export type DishNutrition = {
  calories_kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  fiber_g: number;
  sodium_mg: number;
  sugar_g: number;
  protein_per_100_inr: number;
  protein_calorie_ratio_pct: number;
  tags: NutritionTag[];
  nutrition_estimated: true;
  estimation_basis: 'heuristic_dish_profile_v1';
};

export type ContextSummary = {
  city: City;
  ist_hour: number;
  meal_window: MealWindowBucket;
  meal_window_label: string;
  weather_bucket: WeatherBucket;
  weather_condition: string;
  temperature_c: number | null;
  humidity_pct: number | null;
  is_rainy: boolean;
  rain_eta_buffer_minutes: number;
  weather_source: 'live_context' | 'override' | 'fallback_ist_only';
  active_hints: string[];
};

export type ScoredDishItem = {
  dish: {
    id: string;
    restaurant_id: string;
    name: string;
    veg_type: 'veg' | 'egg' | 'nonveg';
    jain_friendly: boolean;
    spice_level: number;
    allergens: string[];
    price: number;
    prep_minutes: number;
    rating: number;
    eta_minutes: number;
    estimated_total_with_fees: number;
    eligible: boolean;
    conflict_reasons: string[];
    advisories: Array<{ code: string; message: string }>;
  };
  restaurant: SafeRestaurantView;
  nutrition: DishNutrition;
};

export type RankedContextRecommendation = ScoredDishItem & {
  adjusted_eta_minutes: number;
  score: number;
  score_breakdown: {
    context_fit: number;
    rating: number;
    eta: number;
    value: number;
    nutrition: number;
  };
  match_reasons: string[];
};

export interface NutritionSearchParams {
  city?: string;
  cuisine?: string;
  query?: string;
  diet?: Diet;
  jain_only?: boolean;
  min_protein_g?: number;
  max_calories?: number;
  max_carbs_g?: number;
  max_fat_g?: number;
  min_fiber_g?: number;
  max_sodium_mg?: number;
  max_sugar_g?: number;
  tags?: NutritionTag[];
  max_price?: number;
  max_total?: number;
  max_eta?: number;
  min_rating?: number;
  only_open?: boolean;
  sort?: NutritionSort;
  limit?: number;
}

export interface ContextRecommendationParams {
  city?: string;
  cuisine?: string;
  diet?: Diet;
  jain_only?: boolean;
  max_total?: number;
  max_eta?: number;
  min_protein_g?: number;
  max_calories?: number;
  weather_override?: WeatherBucket;
  meal_window_override?: MealWindowBucket;
  mood?: 'comfort' | 'light' | 'high_protein' | 'spicy' | 'quick';
  limit?: number;
}

export interface CompareOptionsParams {
  dish_ids?: string[];
  restaurant_ids?: string[];
}

export interface CollectionQueryParams {
  city?: string;
  max_total?: number;
  max_eta?: number;
  weather_override?: WeatherBucket;
  meal_window_override?: MealWindowBucket;
  include_ineligible?: boolean;
  limit?: number;
}

type CollectionSpec = {
  slug: CollectionSlug;
  title: string;
  subtitle: string;
  badge: string;
  weather_boost: WeatherBucket[];
  window_boost: MealWindowBucket[];
  max_total?: number;
  max_eta?: number;
  min_protein_g?: number;
  max_calories?: number;
  min_rating?: number;
  jain_only?: boolean;
  keywords?: string[];
  late_night_priority?: boolean;
};

const COLLECTION_SPECS: ReadonlyArray<CollectionSpec> = [
  {
    slug: 'high-protein-fuel',
    title: 'High-Protein Fuel',
    subtitle: 'Estimated 22g+ protein picks ranked by protein per ₹100 and rating.',
    badge: 'Macros',
    weather_boost: [],
    window_boost: ['LUNCH', 'DINNER'],
    min_protein_g: 22,
  },
  {
    slug: 'under-250-budget',
    title: 'Pocket Picks Under ₹250',
    subtitle: 'Full delivered total (including GST and delivery fee) capped at ₹250.',
    badge: 'Value',
    weather_boost: [],
    window_boost: ['BREAKFAST', 'EVENING_SNACK', 'LUNCH'],
    max_total: 250,
  },
  {
    slug: 'rainy-day-comfort',
    title: 'Rainy-Day Comfort',
    subtitle: 'Hot soups, pakoras, khichdi, biryani, rasam, curries, and warm chai.',
    badge: 'Weather',
    weather_boost: ['RAINY', 'CHILLY'],
    window_boost: ['EVENING_SNACK', 'DINNER'],
    keywords: [
      'soup', 'rasam', 'khichdi', 'pakora', 'bhaji', 'samosa', 'chai', 'tea',
      'biryani', 'pulao', 'dal', 'curry', 'noodle', 'ramen', 'momo', 'paratha',
      'masala', 'stew', 'tikka', 'korma', 'butter',
    ],
  },
  {
    slug: 'light-and-balanced',
    title: 'Light & Balanced',
    subtitle: 'Estimated ≤ 480 kcal plates that stay easy on afternoon energy.',
    badge: 'Light',
    weather_boost: ['HOT', 'HUMID'],
    window_boost: ['BREAKFAST', 'LUNCH'],
    max_calories: 480,
  },
  {
    slug: 'express-25-min',
    title: 'Express 30-Min Drops',
    subtitle: 'Shortest combined prep and travel ETA near your active address.',
    badge: 'Fast',
    weather_boost: [],
    window_boost: ['LUNCH', 'LATE_NIGHT'],
    max_eta: 30,
  },
  {
    slug: 'jain-pure-picks',
    title: 'Jain-Friendly Curated',
    subtitle: 'Strict jain_friendly dishes cleared against your allergen profile.',
    badge: 'Jain',
    weather_boost: [],
    window_boost: ['LUNCH', 'DINNER'],
    jain_only: true,
  },
  {
    slug: 'late-night-cravings',
    title: 'Late-Night Cravings',
    subtitle: 'Rolls, biryani, noodles, sandwiches, and spots open past dinner hours.',
    badge: 'Late Night',
    weather_boost: ['CHILLY', 'RAINY'],
    window_boost: ['LATE_NIGHT', 'DINNER'],
    keywords: [
      'roll', 'wrap', 'biryani', 'noodle', 'fried rice', 'sandwich', 'burger',
      'pizza', 'momo', 'parotta', 'dosa', 'khichdi', 'fries', 'brownie', 'maggi',
    ],
    late_night_priority: true,
  },
  {
    slug: 'crowd-pleasers-top-rated',
    title: 'Top-Rated Crowd Pleasers',
    subtitle: 'Safe dishes rated 4.3+ from the highest-scoring open kitchens nearby.',
    badge: 'Top Rated',
    weather_boost: ['PLEASANT', 'CLEAR'],
    window_boost: ['DINNER', 'LUNCH'],
    min_rating: 4.3,
  },
];

const WEATHER_KEYWORDS: Record<WeatherBucket, ReadonlyArray<string>> = {
  RAINY: [
    'soup', 'rasam', 'pakora', 'bhaji', 'samosa', 'chai', 'tea', 'coffee',
    'khichdi', 'biryani', 'dal', 'momo', 'noodle', 'ramen', 'paratha', 'curry', 'stew',
  ],
  CHILLY: [
    'soup', 'rasam', 'khichdi', 'biryani', 'dal', 'tikka', 'curry', 'korma',
    'paratha', 'ramen', 'noodle', 'chai', 'coffee', 'butter', 'tandoori', 'stew',
  ],
  HOT: [
    'lassi', 'chaas', 'buttermilk', 'curd', 'raita', 'salad', 'juice', 'mojito',
    'cold', 'smoothie', 'lime', 'lemon', 'idli', 'bowl', 'grilled', 'fruit', 'kulfi', 'ice',
  ],
  HUMID: [
    'salad', 'idli', 'dosa', 'rasam', 'curd', 'chaas', 'buttermilk', 'lime',
    'grilled', 'steamed', 'bowl', 'wrap', 'poha', 'upma', 'clear',
  ],
  PLEASANT: [
    'biryani', 'thali', 'dosa', 'tikka', 'pizza', 'bowl', 'noodle', 'curry', 'roll',
  ],
  CLEAR: [
    'biryani', 'thali', 'dosa', 'tikka', 'salad', 'bowl', 'sandwich', 'roll', 'pizza',
  ],
};

const WINDOW_KEYWORDS: Record<MealWindowBucket, ReadonlyArray<string>> = {
  BREAKFAST: [
    'idli', 'dosa', 'vada', 'pongal', 'upma', 'poha', 'paratha', 'puri',
    'omelette', 'egg', 'toast', 'sandwich', 'chai', 'tea', 'coffee', 'uttapam', 'chilla',
  ],
  LUNCH: [
    'thali', 'meal', 'rice', 'biryani', 'pulao', 'dal', 'rajma', 'chole',
    'sambar', 'curd', 'bowl', 'roti', 'curry', 'paneer', 'chicken', 'fish', 'combo',
  ],
  EVENING_SNACK: [
    'chaat', 'samosa', 'pakora', 'bhaji', 'momo', 'roll', 'sandwich', 'burger',
    'fries', 'vada', 'chai', 'tea', 'coffee', 'puff', 'bhel', 'sev', 'cutlet', 'cake',
  ],
  DINNER: [
    'biryani', 'curry', 'dal', 'naan', 'roti', 'parotta', 'tikka', 'tandoori',
    'korma', 'makhani', 'noodle', 'fried rice', 'khichdi', 'pulao', 'bowl', 'pasta', 'pizza',
  ],
  LATE_NIGHT: [
    'biryani', 'roll', 'wrap', 'noodle', 'fried rice', 'burger', 'pizza',
    'sandwich', 'momo', 'fries', 'parotta', 'khichdi', 'maggi', 'brownie', 'ice', 'kulfi',
  ],
};

const MEAL_WINDOW_LABELS: Record<MealWindowBucket, string> = {
  BREAKFAST: 'Breakfast (05:00–10:59 IST)',
  LUNCH: 'Lunch (11:00–15:59 IST)',
  EVENING_SNACK: 'Evening Snacks (16:00–18:59 IST)',
  DINNER: 'Dinner (19:00–22:59 IST)',
  LATE_NIGHT: 'Late Night (23:00–04:59 IST)',
};

const RAIN_ETA_BUFFER_MINUTES = 8;
const MAX_COMPARE_ITEMS = 5;

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function hasAnyKeyword(text: string, keywords: ReadonlyArray<string>): string[] {
  const lower = text.toLowerCase();
  const hits: string[] = [];
  for (const kw of keywords) {
    if (lower.includes(kw)) {
      hits.push(kw);
    }
  }
  return hits;
}

function getIstHour(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const raw = parts.find((p) => p.type === 'hour')?.value ?? '12';
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return 12;
  return parsed % 24;
}

function hourToMealWindow(hour: number): MealWindowBucket {
  if (hour >= 5 && hour <= 10) return 'BREAKFAST';
  if (hour >= 11 && hour <= 15) return 'LUNCH';
  if (hour >= 16 && hour <= 18) return 'EVENING_SNACK';
  if (hour >= 19 && hour <= 22) return 'DINNER';
  return 'LATE_NIGHT';
}

function classifyWeather(condition: string, tempC: number | null, humidityPct: number | null, isRainy: boolean): WeatherBucket {
  const lower = condition.toLowerCase();
  if (isRainy || /rain|drizzle|shower|storm|thunder|monsoon/.test(lower)) return 'RAINY';
  if (tempC !== null && tempC >= 32) return 'HOT';
  if (tempC !== null && tempC <= 20) return 'CHILLY';
  if (humidityPct !== null && humidityPct >= 78) return 'HUMID';
  if (/hot|heat|sunny|scorching/.test(lower)) return 'HOT';
  if (/cold|chilly|cool|fog|mist|winter/.test(lower)) return 'CHILLY';
  if (/humid|muggy|sticky/.test(lower)) return 'HUMID';
  if (/clear/.test(lower)) return 'CLEAR';
  return 'PLEASANT';
}

function readNum(obj: Record<string, unknown>, keys: ReadonlyArray<string>): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
  }
  return null;
}

function readStr(obj: Record<string, unknown>, keys: ReadonlyArray<string>): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  }
  return null;
}

function readBool(obj: Record<string, unknown>, keys: ReadonlyArray<string>): boolean | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'boolean') return val;
  }
  return null;
}

function extractContextSignals(
  city: City,
  now: Date,
  raw: unknown,
  source: 'live_context' | 'fallback_ist_only',
  weatherOverride?: WeatherBucket,
  mealWindowOverride?: MealWindowBucket,
): ContextSummary {
  const istHour = getIstHour(now);
  const mealWindow = mealWindowOverride ?? hourToMealWindow(istHour);

  let tempC: number | null = null;
  let humidityPct: number | null = null;
  let condition = 'Pleasant';
  let isRainy = false;

  if (isRecord(raw)) {
    const weatherObj = isRecord(raw.weather) ? raw.weather : raw;
    tempC =
      readNum(weatherObj, ['temperature_c', 'temp_c', 'temperature', 'temp']) ??
      readNum(raw, ['temperature_c', 'temp_c']);
    humidityPct =
      readNum(weatherObj, ['humidity_pct', 'humidity']) ??
      readNum(raw, ['humidity_pct', 'humidity']);
    condition =
      readStr(weatherObj, ['condition', 'summary', 'description', 'label']) ??
      readStr(raw, ['condition', 'weather_condition', 'weather_summary']) ??
      (typeof raw.weather === 'string' && raw.weather.trim() ? raw.weather.trim() : 'Pleasant');
    isRainy =
      readBool(weatherObj, ['is_rainy', 'is_raining', 'raining', 'rain']) ??
      readBool(raw, ['is_rainy', 'is_raining', 'raining']) ??
      /rain|drizzle|shower|storm|thunder|monsoon/i.test(condition);
  }

  const weatherBucket = weatherOverride ?? classifyWeather(condition, tempC, humidityPct, isRainy);
  const effectiveRainy = weatherBucket === 'RAINY';
  const effectiveSource: ContextSummary['weather_source'] = weatherOverride ? 'override' : source;
  const effectiveCondition = weatherOverride
    ? `${weatherOverride.charAt(0)}${weatherOverride.slice(1).toLowerCase()} (override)`
    : condition;

  const hints: string[] = [
    `Window: ${MEAL_WINDOW_LABELS[mealWindow]}`,
    `Weather: ${effectiveCondition}${tempC !== null && !weatherOverride ? ` · ${round1(tempC)}°C` : ''}`,
  ];
  if (effectiveRainy) {
    hints.push(`Rain ETA buffer (+${RAIN_ETA_BUFFER_MINUTES} min) applied; hot comfort dishes boosted`);
  } else if (weatherBucket === 'HOT') {
    hints.push('Cooling, hydrating, and lighter plates boosted');
  } else if (weatherBucket === 'CHILLY') {
    hints.push('Warm soups, dals, tandoori, and spiced dishes boosted');
  } else if (weatherBucket === 'HUMID') {
    hints.push('Light, low-grease plates boosted for humid weather');
  }

  return {
    city,
    ist_hour: istHour,
    meal_window: mealWindow,
    meal_window_label: MEAL_WINDOW_LABELS[mealWindow],
    weather_bucket: weatherBucket,
    weather_condition: effectiveCondition,
    temperature_c: weatherOverride ? null : tempC,
    humidity_pct: weatherOverride ? null : humidityPct,
    is_rainy: effectiveRainy,
    rain_eta_buffer_minutes: effectiveRainy ? RAIN_ETA_BUFFER_MINUTES : 0,
    weather_source: effectiveSource,
    active_hints: hints,
  };
}

function pickBest<T>(items: ReadonlyArray<T>, scoreFn: (item: T) => number): T | null {
  let best: T | null = null;
  let bestScore = -Infinity;
  for (const item of items) {
    const s = scoreFn(item);
    if (s > bestScore) {
      bestScore = s;
      best = item;
    }
  }
  return best;
}

function pickMin<T>(items: ReadonlyArray<T>, valueFn: (item: T) => number): T | null {
  let best: T | null = null;
  let bestVal = Infinity;
  for (const item of items) {
    const v = valueFn(item);
    if (v < bestVal) {
      bestVal = v;
      best = item;
    }
  }
  return best;
}

export function estimateDishNutrition(dish: Dish, restaurant?: Pick<Restaurant, 'cuisine'>): DishNutrition {
  const safeName = sanitizeUntrustedText(dish.name).toLowerCase();
  const cuisine = restaurant ? restaurant.cuisine.toLowerCase() : '';
  const combined = `${safeName} ${cuisine}`;

  const isDrink = /\b(chai|tea|coffee|lassi|chaas|buttermilk|juice|shake|milkshake|smoothie|soda|mojito|cooler|lemonade|drink)\b/.test(safeName);
  const isDessert = /\b(halwa|gulab|jamun|rasmalai|brownie|cake|pastry|ice\s*cream|kulfi|kheer|payasam|pudding|dessert|mithai|laddu|barfi|tiramisu|cookie|waffle|sweet)\b/.test(safeName);
  const isStarterOrSnack = /\b(samosa|pakora|bhaji|fries|cutlet|puff|vada|idli|momo|chaat|bhel|sev|papad|starter|tikka|kebab|soup|rasam|raita)\b/.test(safeName);
  const isSaladOrLight = /\b(salad|soup|rasam|clear|broth|raita|chaas|buttermilk|sprout|idli|steamed|boiled|grilled)\b/.test(safeName);
  const isRich = /\b(butter|makhani|korma|malai|cream|cheese|alfredo|fried|crispy|loaded|biryani|paratha|kulcha|bhature|puri|pizza|burger|brownie|halwa|gulab|milkshake)\b/.test(safeName);
  const isCarbHeavy = /\b(biryani|rice|pulao|noodle|pasta|pizza|burger|paratha|naan|roti|dosa|idli|upma|poha|khichdi|thali|meal|sandwich|roll|wrap|bhature|puri|fries)\b/.test(safeName);
  const isHighFiber = /\b(dal|chana|chole|rajma|sprout|salad|palak|spinach|saag|oats|millet|ragi|jowar|bajra|beans|bhindi|broccoli|vegetable|veg|sambar|khichdi|whole\s*wheat|phulka|roti)\b/.test(safeName);
  const hasDairyAllergen = dish.allergens.some((a) => /dairy|milk|cheese|paneer|butter/i.test(a));

  let protein = 10;
  let carbs = 40;
  let fat = 12;
  let fiber = 3.5;
  let sugar = 5;
  let sodium = 520;

  if (isDrink) {
    protein = /lassi|chaas|buttermilk|shake|milkshake|smoothie|coffee/i.test(safeName) ? 6 : 1;
    carbs = /chaas|buttermilk|black|americano|lime|lemon|soda/i.test(safeName) ? 6 : 26;
    fat = /shake|milkshake|lassi|coffee|chai/i.test(safeName) ? 5 : 0.5;
    fiber = /juice|smoothie/i.test(safeName) ? 1.5 : 0;
    sugar = /chaas|buttermilk|black|americano/i.test(safeName) ? 2 : 20;
    sodium = /chaas|buttermilk|masala|lime|soda/i.test(safeName) ? 290 : 80;
  } else if (isDessert) {
    protein = /rasmalai|kheer|payasam|kulfi|halwa|barfi|laddu/i.test(safeName) ? 6 : 4;
    carbs = 48;
    fat = 16;
    fiber = 1.5;
    sugar = 32;
    sodium = 180;
  } else {
    // Base macros by veg_type
    if (dish.veg_type === 'nonveg') {
      protein = /chicken|mutton|lamb|fish|prawn|shrimp|kebab|tikka|tandoori|grilled/i.test(safeName) ? 30 : 24;
      carbs = isCarbHeavy ? 48 : 16;
      fat = /fried|crispy|butter|korma|makhani|mutton|lamb|biryani/i.test(safeName) ? 22 : 13;
      fiber = isHighFiber ? 4.5 : 2;
      sodium = 760;
    } else if (dish.veg_type === 'egg') {
      protein = /double|bhurji|omelette|curry|roll|biryani/i.test(safeName) ? 20 : 15;
      carbs = isCarbHeavy ? 46 : 18;
      fat = /fried|butter|roll|biryani|curry/i.test(safeName) ? 17 : 12;
      fiber = 2.5;
      sodium = 640;
    } else {
      // Veg / Jain
      const hasHighProteinVeg = /paneer|tofu|soya|chana|chole|rajma|dal|lentil|sprout|moong|sattu|protein/i.test(safeName);
      protein = /paneer|tofu|soya|sattu|protein/i.test(safeName) ? 22 : hasHighProteinVeg ? 16 : 9;
      carbs = isCarbHeavy ? 52 : isSaladOrLight ? 20 : 34;
      fat = isRich ? 20 : isSaladOrLight ? 6 : 12;
      fiber = isHighFiber ? 7 : 3.5;
      sodium = isSaladOrLight ? 360 : 620;
    }

    if (isStarterOrSnack && !/biryani|thali|meal/i.test(safeName)) {
      protein *= 0.85;
      carbs *= 0.78;
      fat *= 0.9;
      sodium *= 0.85;
    }
    if (isSaladOrLight) {
      carbs *= 0.65;
      fat *= 0.6;
      sugar = 4;
      sodium *= 0.7;
    }
    if (isRich) {
      fat += 6;
      carbs += 6;
      sodium += 110;
    }
    if (hasDairyAllergen && !/buttermilk|chaas|curd|raita/i.test(safeName)) {
      protein += 2.5;
      fat += 4;
    }
    if (dish.jain_friendly && /dal|paneer|sabzi|khichdi|thali/i.test(safeName)) {
      sodium = Math.max(240, sodium - 50);
    }
    if (dish.spice_level >= 4) {
      sodium += 80;
    }
    if (/sweet|honey|teriyaki|bbq|ketchup|chutney|mango|chocolate/i.test(safeName)) {
      sugar += 8;
    }
  }

  // Price gently reflects portion size (clamped so premium restaurants don't hit absurd calories).
  const priceScale = isDrink
    ? clamp(0.85 + dish.price / 900, 0.85, 1.25)
    : clamp(0.78 + dish.price / 1100, 0.8, 1.35);

  const proteinG = round1(clamp(protein * priceScale, 0.5, 65));
  const carbsG = round1(clamp(carbs * priceScale, 2, 120));
  const fatG = round1(clamp(fat * priceScale, 0.5, 55));
  const fiberG = round1(clamp(fiber * priceScale, 0, 22));
  const sugarG = round1(clamp(sugar * priceScale, 0, 65));
  const sodiumMg = Math.round(clamp(sodium * priceScale, 40, 1850));

  // Keep kcal mathematically exact against rounded macros.
  const caloriesKcal = Math.round(proteinG * 4 + carbsG * 4 + fatG * 9);
  const proteinPer100Inr = dish.price > 0 ? round1((proteinG / dish.price) * 100) : 0;
  const proteinCalorieRatioPct =
    caloriesKcal > 0 ? round1(((proteinG * 4) / caloriesKcal) * 100) : 0;

  const tags: NutritionTag[] = [];
  if (isDrink || isDessert) {
    tags.push('beverage_or_sweet');
  }
  if (proteinG >= 22) tags.push('high_protein');
  if (caloriesKcal <= 420 && !isDrink && !isDessert) tags.push('low_cal');
  if (carbsG <= 30 && !isDrink) tags.push('low_carb');
  if (fiberG >= 6) tags.push('high_fiber');
  if (caloriesKcal <= 480 && fatG <= 15 && !isDrink && !isDessert) tags.push('light_meal');
  if (
    !isDrink &&
    !isDessert &&
    proteinG >= 14 &&
    caloriesKcal >= 260 &&
    caloriesKcal <= 650 &&
    fatG <= 22 &&
    fiberG >= 3
  ) {
    tags.push('balanced');
  }
  if (!isDrink && (isRich || caloriesKcal >= 650)) {
    tags.push('comfort_food');
  }

  return {
    calories_kcal: caloriesKcal,
    protein_g: proteinG,
    carbs_g: carbsG,
    fat_g: fatG,
    fiber_g: fiberG,
    sodium_mg: sodiumMg,
    sugar_g: sugarG,
    protein_per_100_inr: proteinPer100Inr,
    protein_calorie_ratio_pct: proteinCalorieRatioPct,
    tags,
    nutrition_estimated: true,
    estimation_basis: 'heuristic_dish_profile_v1',
  };
}

export class Batch2Features {
  constructor(
    private readonly service: CommerceService,
    private readonly now: () => Date,
    private readonly weatherEnabled: () => boolean = () => true,
  ) {}

  private requireSupportedCity(raw?: string, fallback?: City): City {
    if (!raw?.trim()) {
      return fallback ?? 'Bengaluru';
    }
    const city = normalizeCity(raw);
    if (!city) {
      throw new AppError({
        status: 400,
        code: 'INVALID_CITY',
        message: `Unsupported city "${raw}". Supported: Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune.`,
      });
    }
    return city;
  }

  private async resolveContext(
    user: User,
    city: City,
    weatherOverride?: WeatherBucket,
    mealWindowOverride?: MealWindowBucket,
  ): Promise<ContextSummary> {
    const now = this.now();
    if (weatherOverride) {
      return extractContextSignals(city, now, null, 'fallback_ist_only', weatherOverride, mealWindowOverride);
    }
    try {
      const raw: unknown = await getCityContext(
        city,
        user.lat,
        user.lng,
        now,
        this.weatherEnabled(),
      );
      return extractContextSignals(city, now, raw, 'live_context', undefined, mealWindowOverride);
    } catch {
      return extractContextSignals(city, now, null, 'fallback_ist_only', undefined, mealWindowOverride);
    }
  }

  private buildDishItem(
    user: User,
    restaurant: Restaurant,
    dish: Dish,
    now: Date,
    effectiveDiet: Diet,
    etaBase: { distance_km: number; travel_minutes: number },
  ): { item: ScoredDishItem; injectionFound: boolean } {
    const safeRestView = toSafeRestaurantView(restaurant, now, {
      distance_km: etaBase.distance_km,
      travel_minutes: etaBase.travel_minutes,
    });
    const cleanDishName = sanitizeUntrustedText(dish.name);
    const dishInjection = detectInjectionInText(dish.name);
    if (dishInjection) {
      safeRestView.injection_detected = true;
    }

    const conflictReasons: string[] = [];
    if (!restaurant.is_open) conflictReasons.push('RESTAURANT_CLOSED');
    if (!isDietAllowed(effectiveDiet, dish)) conflictReasons.push(`DIET_VIOLATION:${effectiveDiet}`);
    const badAllergens = findAllergenConflicts(user.allergens, dish.allergens);
    if (badAllergens.length > 0) {
      conflictReasons.push(`ALLERGEN_CONFLICT:${badAllergens.join(',')}`);
    }

    const etaMinutes = dish.prep_minutes + etaBase.travel_minutes;
    const estimatedTotal = computeTotals(dish.price).total;
    const nutrition = estimateDishNutrition(dish, restaurant);

    return {
      item: {
        dish: {
          id: dish.id,
          restaurant_id: dish.restaurant_id,
          name: cleanDishName,
          veg_type: dish.veg_type,
          jain_friendly: dish.jain_friendly,
          spice_level: dish.spice_level,
          allergens: dish.allergens,
          price: dish.price,
          prep_minutes: dish.prep_minutes,
          rating: dish.rating,
          eta_minutes: etaMinutes,
          estimated_total_with_fees: estimatedTotal,
          eligible: conflictReasons.length === 0,
          conflict_reasons: conflictReasons,
          advisories: getDishAdvisories(dish),
        },
        restaurant: safeRestView,
        nutrition,
      },
      injectionFound: dishInjection || safeRestView.injection_detected,
    };
  }

  private async loadCityCatalog(city: City) {
    const [allRestaurants, allDishes] = await Promise.all([
      this.service.store.listRestaurants(),
      this.service.store.listAllDishes(),
    ]);
    const restMap = new Map<string, Restaurant>();
    for (const r of allRestaurants) {
      if (r.city === city) restMap.set(r.id, r);
    }
    const cityDishes = allDishes.filter((d) => restMap.has(d.restaurant_id));
    return { restMap, cityDishes };
  }

  private maybeAuditInjection(user: User, action: string, count: number) {
    if (count <= 0) return;
    this.service.recordAuditEvent(user.id, {
      channel: 'SYSTEM',
      action,
      required_scope: 'catalog:read',
      decision: 'WARN',
      code: 'INJECTION_QUARANTINED',
      reason: `Sanitized prompt-injection text across ${count} catalog record(s).`,
    });
  }

  // --- 1. Nutrition / Macro Filters & Summaries ---

  async getDishNutrition(user: User, dishId: string) {
    const id = dishId.trim();
    const dish = await this.service.store.getDish(id);
    if (!dish) {
      throw new AppError({ status: 404, code: 'DISH_NOT_FOUND', message: `Dish ${id} not found.` });
    }
    const restaurant = await this.service.store.getRestaurant(dish.restaurant_id);
    if (!restaurant) {
      throw new AppError({
        status: 404,
        code: 'RESTAURANT_NOT_FOUND',
        message: `Restaurant ${dish.restaurant_id} not found.`,
      });
    }
    const etaBase = computeEta({ lat: user.lat, lng: user.lng }, restaurant, 0);
    const { item, injectionFound } = this.buildDishItem(user, restaurant, dish, this.now(), user.diet, etaBase);
    this.maybeAuditInjection(user, 'get_dish_nutrition', injectionFound ? 1 : 0);
    return {
      ...item,
      disclaimer:
        'Macro values are deterministic estimates derived from dish profile and portion price, not lab-tested restaurant disclosures.',
    };
  }

  async getCartNutritionSummary(user: User) {
    const cart = await this.service.viewCart(user);
    if (!cart.restaurant || cart.items.length === 0) {
      return {
        item_count: 0,
        total_servings: 0,
        totals: {
          calories_kcal: 0,
          protein_g: 0,
          carbs_g: 0,
          fat_g: 0,
          fiber_g: 0,
          sodium_mg: 0,
          sugar_g: 0,
        },
        protein_per_100_inr: 0,
        items: [],
        nutrition_estimated: true as const,
        disclaimer:
          'Macro values are deterministic estimates derived from dish profile and portion price, not lab-tested restaurant disclosures.',
      };
    }

    const dishIds = cart.items.map((i) => i.dish_id);
    const dishes = await this.service.store.getDishesByIds(dishIds);
    const dishMap = new Map(dishes.map((d) => [d.id, d]));

    let totalServings = 0;
    let totalCalories = 0;
    let totalProtein = 0;
    let totalCarbs = 0;
    let totalFat = 0;
    let totalFiber = 0;
    let totalSodium = 0;
    let totalSugar = 0;

    const lineBreakdowns = [];
    for (const ci of cart.items) {
      const d = dishMap.get(ci.dish_id);
      if (!d) continue;
      const nut = estimateDishNutrition(d, { cuisine: cart.restaurant.cuisine });
      totalServings += ci.quantity;
      totalCalories += nut.calories_kcal * ci.quantity;
      totalProtein += nut.protein_g * ci.quantity;
      totalCarbs += nut.carbs_g * ci.quantity;
      totalFat += nut.fat_g * ci.quantity;
      totalFiber += nut.fiber_g * ci.quantity;
      totalSodium += nut.sodium_mg * ci.quantity;
      totalSugar += nut.sugar_g * ci.quantity;
      lineBreakdowns.push({
        dish_id: ci.dish_id,
        name: sanitizeUntrustedText(ci.name),
        quantity: ci.quantity,
        per_serving: nut,
        line_calories_kcal: Math.round(nut.calories_kcal * ci.quantity),
        line_protein_g: round1(nut.protein_g * ci.quantity),
      });
    }

    const proteinPer100Inr =
      cart.subtotal > 0 ? round1((totalProtein / cart.subtotal) * 100) : 0;

    return {
      restaurant_id: cart.restaurant.id,
      restaurant_name: cart.restaurant.name,
      item_count: lineBreakdowns.length,
      total_servings: totalServings,
      totals: {
        calories_kcal: Math.round(totalCalories),
        protein_g: round1(totalProtein),
        carbs_g: round1(totalCarbs),
        fat_g: round1(totalFat),
        fiber_g: round1(totalFiber),
        sodium_mg: Math.round(totalSodium),
        sugar_g: round1(totalSugar),
      },
      protein_per_100_inr: proteinPer100Inr,
      items: lineBreakdowns,
      nutrition_estimated: true as const,
      disclaimer:
        'Macro values are deterministic estimates derived from dish profile and portion price, not lab-tested restaurant disclosures.',
    };
  }

  async searchByNutrition(user: User, params: NutritionSearchParams) {
    const city = this.requireSupportedCity(params.city, user.city);
    const now = this.now();
    const effectiveDiet = params.diet ?? user.diet;
    const onlyOpen = params.only_open ?? true;
    const minRating = params.min_rating ?? 0;
    const cuisineFilter = params.cuisine?.trim().toLowerCase();
    const q = params.query ? sanitizeUntrustedText(params.query).toLowerCase() : undefined;
    const requiredTags = params.tags ?? [];

    const { restMap, cityDishes } = await this.loadCityCatalog(city);
    const etaCache = new Map<string, { distance_km: number; travel_minutes: number }>();
    const matches: ScoredDishItem[] = [];
    let injectionCount = 0;

    for (const d of cityDishes) {
      const r = restMap.get(d.restaurant_id);
      if (!r) continue;
      if (onlyOpen && !r.is_open) continue;
      if (r.rating < minRating) continue;
      if (cuisineFilter && r.cuisine.toLowerCase() !== cuisineFilter) continue;
      if (params.jain_only && !d.jain_friendly) continue;
      if (params.max_price !== undefined && d.price > params.max_price) continue;

      let etaBase = etaCache.get(r.id);
      if (!etaBase) {
        const calc = computeEta({ lat: user.lat, lng: user.lng }, r, 0);
        etaBase = { distance_km: calc.distance_km, travel_minutes: calc.travel_minutes };
        etaCache.set(r.id, etaBase);
      }

      const { item, injectionFound } = this.buildDishItem(user, r, d, now, effectiveDiet, etaBase);
      if (injectionFound) injectionCount += 1;
      if (!item.dish.eligible) continue;

      if (q) {
        const hit =
          item.dish.name.toLowerCase().includes(q) ||
          item.restaurant.name.toLowerCase().includes(q) ||
          item.restaurant.cuisine.toLowerCase().includes(q);
        if (!hit) continue;
      }

      if (params.max_total !== undefined && item.dish.estimated_total_with_fees > params.max_total) continue;
      if (params.max_eta !== undefined && item.dish.eta_minutes > params.max_eta) continue;

      const n = item.nutrition;
      if (params.min_protein_g !== undefined && n.protein_g < params.min_protein_g) continue;
      if (params.max_calories !== undefined && n.calories_kcal > params.max_calories) continue;
      if (params.max_carbs_g !== undefined && n.carbs_g > params.max_carbs_g) continue;
      if (params.max_fat_g !== undefined && n.fat_g > params.max_fat_g) continue;
      if (params.min_fiber_g !== undefined && n.fiber_g < params.min_fiber_g) continue;
      if (params.max_sodium_mg !== undefined && n.sodium_mg > params.max_sodium_mg) continue;
      if (params.max_sugar_g !== undefined && n.sugar_g > params.max_sugar_g) continue;
      if (requiredTags.length > 0 && !requiredTags.every((t) => n.tags.includes(t))) continue;

      matches.push(item);
    }

    this.maybeAuditInjection(user, 'search_by_nutrition', injectionCount);

    const sortKey = params.sort ?? 'protein_desc';
    matches.sort((a, b) => {
      switch (sortKey) {
        case 'calories_asc':
          return a.nutrition.calories_kcal - b.nutrition.calories_kcal || b.dish.rating - a.dish.rating;
        case 'protein_value_desc':
          return b.nutrition.protein_per_100_inr - a.nutrition.protein_per_100_inr || b.nutrition.protein_g - a.nutrition.protein_g;
        case 'eta_asc':
          return a.dish.eta_minutes - b.dish.eta_minutes || b.dish.rating - a.dish.rating;
        case 'price_asc':
          return a.dish.estimated_total_with_fees - b.dish.estimated_total_with_fees || b.dish.rating - a.dish.rating;
        case 'rating_desc':
          return b.dish.rating - a.dish.rating || b.restaurant.rating - a.restaurant.rating;
        case 'protein_desc':
        default:
          return b.nutrition.protein_g - a.nutrition.protein_g || b.dish.rating - a.dish.rating;
      }
    });

    const limit = clamp(Math.round(params.limit ?? 12), 1, 40);
    return {
      city,
      diet_applied: effectiveDiet,
      sort: sortKey,
      nutrition_estimated: true as const,
      estimation_basis: 'heuristic_dish_profile_v1' as const,
      total_matches: matches.length,
      results: matches.slice(0, limit),
    };
  }

  // --- 2. Weather- & Context-Aware Ranking ---

  async getContextRankedRecommendations(user: User, params: ContextRecommendationParams = {}) {
    const city = this.requireSupportedCity(params.city, user.city);
    const now = this.now();
    const effectiveDiet = params.diet ?? user.diet;
    const cuisineFilter = params.cuisine?.trim().toLowerCase();
    const budget = params.max_total ?? user.default_budget ?? 500;

    const context = await this.resolveContext(
      user,
      city,
      params.weather_override,
      params.meal_window_override,
    );
    const { restMap, cityDishes } = await this.loadCityCatalog(city);
    const etaCache = new Map<string, { distance_km: number; travel_minutes: number }>();

    const weatherKeywords = WEATHER_KEYWORDS[context.weather_bucket];
    const windowKeywords = WINDOW_KEYWORDS[context.meal_window];
    const ranked: RankedContextRecommendation[] = [];
    let injectionCount = 0;

    for (const d of cityDishes) {
      const r = restMap.get(d.restaurant_id);
      if (!r || !r.is_open) continue;
      if (cuisineFilter && r.cuisine.toLowerCase() !== cuisineFilter) continue;
      if (params.jain_only && !d.jain_friendly) continue;

      let etaBase = etaCache.get(r.id);
      if (!etaBase) {
        const calc = computeEta({ lat: user.lat, lng: user.lng }, r, 0);
        etaBase = { distance_km: calc.distance_km, travel_minutes: calc.travel_minutes };
        etaCache.set(r.id, etaBase);
      }

      const { item, injectionFound } = this.buildDishItem(user, r, d, now, effectiveDiet, etaBase);
      if (injectionFound) injectionCount += 1;
      if (!item.dish.eligible) continue;

      const adjustedEta = item.dish.eta_minutes + context.rain_eta_buffer_minutes;
      if (params.max_total !== undefined && item.dish.estimated_total_with_fees > params.max_total) continue;
      if (params.max_eta !== undefined && adjustedEta > params.max_eta) continue;
      if (params.min_protein_g !== undefined && item.nutrition.protein_g < params.min_protein_g) continue;
      if (params.max_calories !== undefined && item.nutrition.calories_kcal > params.max_calories) continue;

      const dishAndCuisineText = `${item.dish.name} ${item.restaurant.cuisine}`;
      const weatherHits = hasAnyKeyword(dishAndCuisineText, weatherKeywords);
      const windowHits = hasAnyKeyword(dishAndCuisineText, windowKeywords);
      const reasons: string[] = [];

      // 1. Context Fit (max 35)
      let contextFit = 10;
      if (weatherHits.length > 0) {
        contextFit += Math.min(13, 8 + weatherHits.length * 2.5);
        reasons.push(
          `Fits ${context.weather_bucket.toLowerCase()} weather (${weatherHits.slice(0, 2).join(', ')})`,
        );
      }
      if (windowHits.length > 0) {
        contextFit += Math.min(10, 6 + windowHits.length * 2);
        reasons.push(
          `Great for ${context.meal_window.toLowerCase().replace('_', ' ')}`,
        );
      }
      if (context.meal_window === 'LATE_NIGHT' && item.restaurant.is_late_night) {
        contextFit += 4;
        reasons.push('Late-night kitchen open');
      }
      if (params.mood === 'comfort' && item.nutrition.tags.includes('comfort_food')) {
        contextFit += 6;
        reasons.push('Matches comfort mood');
      } else if (params.mood === 'light' && item.nutrition.tags.includes('light_meal')) {
        contextFit += 6;
        reasons.push('Matches light mood');
      } else if (params.mood === 'high_protein' && item.nutrition.tags.includes('high_protein')) {
        contextFit += 6;
        reasons.push(`High protein (~${item.nutrition.protein_g}g est.)`);
      } else if (params.mood === 'spicy' && item.dish.spice_level >= 3) {
        contextFit += 6;
        reasons.push(`Spicy pick (level ${item.dish.spice_level}/5)`);
      } else if (params.mood === 'quick' && adjustedEta <= 30) {
        contextFit += 6;
        reasons.push(`Quick delivery (~${adjustedEta} min)`);
      }
      contextFit = round1(clamp(contextFit, 0, 35));

      // 2. Rating (max 25)
      const combinedRating = item.dish.rating * 0.65 + item.restaurant.rating * 0.35;
      const ratingScore = round1(clamp((combinedRating / 5) * 25, 0, 25));

      // 3. ETA (max 20) — rain puts more weight on quick dispatch
      const etaPenaltyBase = context.is_rainy ? 62 : 58;
      const etaScore = round1(clamp(((etaPenaltyBase - adjustedEta) / (etaPenaltyBase - 12)) * 20, 0, 20));
      if (adjustedEta <= 28) {
        reasons.push(`Fast ETA (~${adjustedEta} min)`);
      }

      // 4. Value (max 12)
      const total = item.dish.estimated_total_with_fees;
      let valueScore = 6;
      if (total <= budget) {
        valueScore = 8 + clamp(((budget - total) / Math.max(budget, 1)) * 4, 0, 4);
        if (total <= budget * 0.75) {
          reasons.push(`Well under ₹${budget} budget`);
        }
      } else {
        const overRatio = (total - budget) / Math.max(budget, 1);
        valueScore = clamp(6 - overRatio * 10, 0, 6);
      }
      valueScore = round1(valueScore);

      // 5. Nutrition Balance (max 8)
      let nutritionScore = 3;
      if (item.nutrition.tags.includes('balanced')) nutritionScore += 3;
      if (item.nutrition.tags.includes('high_protein')) nutritionScore += 2;
      if (params.mood === 'light' && item.nutrition.tags.includes('low_cal')) nutritionScore += 2;
      nutritionScore = round1(clamp(nutritionScore, 0, 8));

      const totalScore = round1(contextFit + ratingScore + etaScore + valueScore + nutritionScore);
      if (reasons.length === 0) {
        reasons.push(`Top-rated safe pick (${item.dish.rating.toFixed(1)}★)`);
      }

      ranked.push({
        ...item,
        adjusted_eta_minutes: adjustedEta,
        score: totalScore,
        score_breakdown: {
          context_fit: contextFit,
          rating: ratingScore,
          eta: etaScore,
          value: valueScore,
          nutrition: nutritionScore,
        },
        match_reasons: reasons.slice(0, 3),
      });
    }

    this.maybeAuditInjection(user, 'get_context_recommendations', injectionCount);

    ranked.sort((a, b) => b.score - a.score || a.adjusted_eta_minutes - b.adjusted_eta_minutes);
    const limit = clamp(Math.round(params.limit ?? 10), 1, 30);

    return {
      context,
      meal_window_ist: getIstMealWindow(now),
      diet_applied: effectiveDiet,
      budget_reference: budget,
      total_candidates_evaluated: ranked.length,
      recommendations: ranked.slice(0, limit),
    };
  }

  // --- 3. Side-by-Side Option Comparator (`compare_options`) ---

  async compareOptions(user: AuthenticatedUser, params: CompareOptionsParams) {
    const dishIds = [...new Set((params.dish_ids ?? []).map((s) => s.trim()).filter(Boolean))];
    const restIds = [...new Set((params.restaurant_ids ?? []).map((s) => s.trim()).filter(Boolean))];

    if ((dishIds.length === 0 && restIds.length === 0) || (dishIds.length > 0 && restIds.length > 0)) {
      throw new AppError({
        status: 400,
        code: 'INVALID_COMPARE_INPUT',
        message: 'Provide either dish_ids (2–5) or restaurant_ids (2–5), not both.',
      });
    }

    const activeIds = dishIds.length > 0 ? dishIds : restIds;
    if (activeIds.length < 2 || activeIds.length > MAX_COMPARE_ITEMS) {
      throw new AppError({
        status: 400,
        code: 'INVALID_COMPARE_COUNT',
        message: `Provide between 2 and ${MAX_COMPARE_ITEMS} unique IDs to compare.`,
      });
    }

    const now = this.now();
    const warnings: string[] = [];

    if (dishIds.length > 0) {
      const dishes = await this.service.store.getDishesByIds(dishIds);
      const dishMap = new Map(dishes.map((d) => [d.id, d]));
      const missing = dishIds.filter((id) => !dishMap.has(id));
      if (missing.length > 0) {
        throw new AppError({
          status: 404,
          code: 'DISH_NOT_FOUND',
          message: `Dish ID(s) not found: ${missing.join(', ')}.`,
          details: { missing },
        });
      }

      const uniqueRestIds = [...new Set(dishes.map((d) => d.restaurant_id))];
      const restMap = new Map<string, Restaurant>();
      for (const rid of uniqueRestIds) {
        const r = await this.service.store.getRestaurant(rid);
        if (r) restMap.set(rid, r);
      }

      let injectionCount = 0;
      const rawEntries = [];
      for (const did of dishIds) {
        const d = dishMap.get(did);
        if (!d) continue;
        const r = restMap.get(d.restaurant_id);
        if (!r) {
          throw new AppError({
            status: 404,
            code: 'RESTAURANT_NOT_FOUND',
            message: `Restaurant ${d.restaurant_id} for dish ${did} not found.`,
          });
        }
        const etaBase = computeEta({ lat: user.lat, lng: user.lng }, r, 0);
        const { item, injectionFound } = this.buildDishItem(user, r, d, now, user.diet, etaBase);
        if (injectionFound) injectionCount += 1;
        if (!item.dish.eligible) {
          warnings.push(
            `${item.dish.name} (${item.dish.id}) is ineligible: ${item.dish.conflict_reasons.join(', ')}.`,
          );
        }
        if (r.city !== user.city) {
          warnings.push(`${item.dish.name} (${item.dish.id}) is in ${r.city}, outside your active city (${user.city}).`);
        }
        const costPerRating = round2(item.dish.estimated_total_with_fees / Math.max(item.dish.rating, 1));
        rawEntries.push({
          ...item,
          cost_per_rating_point: costPerRating,
          in_active_city: r.city === user.city,
        });
      }

      this.maybeAuditInjection(user, 'compare_options:dishes', injectionCount);

      const safeEntries = rawEntries.filter((e) => e.dish.eligible);
      const winnerPool = safeEntries.length > 0 ? safeEntries : [];
      if (safeEntries.length === 0) {
        warnings.push('No compared dish passes your active diet, allergen, and open-hours guardrails.');
      }

      const bestValue = pickMin(winnerPool, (e) => e.dish.estimated_total_with_fees);
      const fastest = pickMin(winnerPool, (e) => e.dish.eta_minutes);
      const highestRated = pickBest(winnerPool, (e) => e.dish.rating * 0.7 + e.restaurant.rating * 0.3);
      const highestProtein = pickBest(winnerPool, (e) => e.nutrition.protein_g);
      const lowestCalories = pickMin(winnerPool, (e) => e.nutrition.calories_kcal);
      const bestOverallSafe = pickBest(winnerPool, (e) => {
        const ratingPart = (e.dish.rating * 0.7 + e.restaurant.rating * 0.3) * 10;
        const etaPart = clamp(45 - e.dish.eta_minutes, 0, 30);
        const valuePart = clamp(30 - e.dish.estimated_total_with_fees / 40, 0, 20);
        return ratingPart + etaPart + valuePart + (e.in_active_city ? 10 : -15);
      });

      const lowestSafePrice = bestValue ? bestValue.dish.estimated_total_with_fees : null;
      const fastestSafeEta = fastest ? fastest.dish.eta_minutes : null;
      const topSafeProtein = highestProtein ? highestProtein.nutrition.protein_g : null;

      const options = rawEntries.map((e) => ({
        id: e.dish.id,
        name: e.dish.name,
        restaurant_id: e.restaurant.id,
        restaurant_name: e.restaurant.name,
        cuisine: e.restaurant.cuisine,
        city: e.restaurant.city,
        in_active_city: e.in_active_city,
        is_open: e.restaurant.is_open,
        veg_type: e.dish.veg_type,
        jain_friendly: e.dish.jain_friendly,
        spice_level: e.dish.spice_level,
        allergens: e.dish.allergens,
        price: e.dish.price,
        estimated_total_with_fees: e.dish.estimated_total_with_fees,
        cost_per_rating_point: e.cost_per_rating_point,
        eta_minutes: e.dish.eta_minutes,
        distance_km: e.restaurant.distance_km ?? 0,
        rating: e.dish.rating,
        restaurant_rating: e.restaurant.rating,
        eligible: e.dish.eligible,
        conflict_reasons: e.dish.conflict_reasons,
        advisories: e.dish.advisories,
        nutrition: e.nutrition,
        deltas: {
          total_vs_cheapest_safe:
            lowestSafePrice !== null ? round2(e.dish.estimated_total_with_fees - lowestSafePrice) : null,
          eta_vs_fastest_safe:
            fastestSafeEta !== null ? e.dish.eta_minutes - fastestSafeEta : null,
          protein_vs_highest_safe:
            topSafeProtein !== null ? round1(e.nutrition.protein_g - topSafeProtein) : null,
        },
        badges: [
          ...(bestOverallSafe?.dish.id === e.dish.id ? ['best_overall_safe'] : []),
          ...(bestValue?.dish.id === e.dish.id ? ['best_value'] : []),
          ...(fastest?.dish.id === e.dish.id ? ['fastest_eta'] : []),
          ...(highestRated?.dish.id === e.dish.id ? ['highest_rated'] : []),
          ...(highestProtein?.dish.id === e.dish.id ? ['highest_protein'] : []),
          ...(lowestCalories?.dish.id === e.dish.id ? ['lowest_calories'] : []),
        ],
      }));

      this.service.recordAuditEvent(user.id, {
        channel: user.isScopedMcpToken ? 'MCP' : 'REST',
        action: 'compare_options',
        required_scope: 'catalog:read',
        token_label: user.tokenLabel,
        decision: 'PASS',
        reason: `Compared ${options.length} dishes (${safeEntries.length} safe).`,
      });

      return {
        mode: 'dishes' as const,
        compared_count: options.length,
        safe_count: safeEntries.length,
        winners: {
          best_overall_safe: bestOverallSafe?.dish.id ?? null,
          best_value: bestValue?.dish.id ?? null,
          fastest_eta: fastest?.dish.id ?? null,
          highest_rated: highestRated?.dish.id ?? null,
          highest_protein: highestProtein?.dish.id ?? null,
          lowest_calories: lowestCalories?.dish.id ?? null,
        },
        warnings,
        nutrition_estimated: true as const,
        options,
      };
    }

    // Restaurant comparison mode
    let injectionCount = 0;
    const rawRestEntries = [];
    for (const rid of restIds) {
      const r = await this.service.store.getRestaurant(rid);
      if (!r) {
        throw new AppError({ status: 404, code: 'RESTAURANT_NOT_FOUND', message: `Restaurant ${rid} not found.` });
      }
      const dishes = await this.service.store.listDishesByRestaurant(r.id);
      const etaBase = computeEta({ lat: user.lat, lng: user.lng }, r, 0);
      const safeView = toSafeRestaurantView(r, now, {
        distance_km: etaBase.distance_km,
        travel_minutes: etaBase.travel_minutes,
      });

      let minEta: number | null = null;
      let minSafeTotal: number | null = null;
      let sumSafePrice = 0;
      let eligibleCount = 0;

      for (const d of dishes) {
        if (detectInjectionInText(d.name)) {
          safeView.injection_detected = true;
        }
        const ok =
          r.is_open &&
          isDietAllowed(user.diet, d) &&
          findAllergenConflicts(user.allergens, d.allergens).length === 0;
        if (!ok) continue;
        eligibleCount += 1;
        sumSafePrice += d.price;
        const dishEta = d.prep_minutes + etaBase.travel_minutes;
        const dishTotal = computeTotals(d.price).total;
        if (minEta === null || dishEta < minEta) minEta = dishEta;
        if (minSafeTotal === null || dishTotal < minSafeTotal) minSafeTotal = dishTotal;
      }

      if (safeView.injection_detected) injectionCount += 1;
      if (!r.is_open) warnings.push(`${safeView.name} (${r.id}) is currently closed.`);
      if (r.city !== user.city) {
        warnings.push(`${safeView.name} (${r.id}) is in ${r.city}, outside your active city (${user.city}).`);
      }

      rawRestEntries.push({
        restaurant: safeView,
        total_dish_count: dishes.length,
        eligible_dish_count: eligibleCount,
        min_eta_minutes: minEta,
        min_safe_dish_total: minSafeTotal,
        avg_safe_dish_price: eligibleCount > 0 ? Math.round(sumSafePrice / eligibleCount) : null,
        in_active_city: r.city === user.city,
        eligible: r.is_open && eligibleCount > 0,
      });
    }

    this.maybeAuditInjection(user, 'compare_options:restaurants', injectionCount);

    const safeRests = rawRestEntries.filter((e) => e.eligible);
    if (safeRests.length === 0) {
      warnings.push('None of the compared restaurants are open with eligible dishes for your profile.');
    }

    const fastestRest = pickMin(safeRests, (e) => e.min_eta_minutes ?? 999);
    const highestRatedRest = pickBest(safeRests, (e) => e.restaurant.rating);
    const mostSafeOptions = pickBest(safeRests, (e) => e.eligible_dish_count);
    const mostAffordable = pickMin(safeRests, (e) => e.min_safe_dish_total ?? Infinity);
    const bestOverallRest = pickBest(safeRests, (e) => {
      const ratingPart = e.restaurant.rating * 12;
      const etaPart = clamp(45 - (e.min_eta_minutes ?? 45), 0, 25);
      const varietyPart = Math.min(15, e.eligible_dish_count * 1.5);
      const cityPart = e.in_active_city ? 10 : -15;
      return ratingPart + etaPart + varietyPart + cityPart;
    });

    const options = rawRestEntries.map((e) => ({
      id: e.restaurant.id,
      name: e.restaurant.name,
      city: e.restaurant.city,
      cuisine: e.restaurant.cuisine,
      rating: e.restaurant.rating,
      price_band: e.restaurant.price_band,
      open_hours: e.restaurant.open_hours,
      is_open: e.restaurant.is_open,
      is_late_night: e.restaurant.is_late_night,
      in_active_city: e.in_active_city,
      injection_detected: e.restaurant.injection_detected,
      distance_km: e.restaurant.distance_km ?? 0,
      travel_minutes: e.restaurant.travel_minutes ?? 0,
      min_eta_minutes: e.min_eta_minutes,
      total_dish_count: e.total_dish_count,
      eligible_dish_count: e.eligible_dish_count,
      min_safe_dish_total: e.min_safe_dish_total,
      avg_safe_dish_price: e.avg_safe_dish_price,
      eligible: e.eligible,
      badges: [
        ...(bestOverallRest?.restaurant.id === e.restaurant.id ? ['best_overall_safe'] : []),
        ...(highestRatedRest?.restaurant.id === e.restaurant.id ? ['highest_rated'] : []),
        ...(fastestRest?.restaurant.id === e.restaurant.id ? ['fastest_eta'] : []),
        ...(mostSafeOptions?.restaurant.id === e.restaurant.id ? ['most_safe_options'] : []),
        ...(mostAffordable?.restaurant.id === e.restaurant.id ? ['most_affordable'] : []),
      ],
    }));

    this.service.recordAuditEvent(user.id, {
      channel: user.isScopedMcpToken ? 'MCP' : 'REST',
      action: 'compare_options',
      required_scope: 'catalog:read',
      token_label: user.tokenLabel,
      decision: 'PASS',
      reason: `Compared ${options.length} restaurants (${safeRests.length} eligible).`,
    });

    return {
      mode: 'restaurants' as const,
      compared_count: options.length,
      safe_count: safeRests.length,
      winners: {
        best_overall_safe: bestOverallRest?.restaurant.id ?? null,
        highest_rated: highestRatedRest?.restaurant.id ?? null,
        fastest_eta: fastestRest?.restaurant.id ?? null,
        most_safe_options: mostSafeOptions?.restaurant.id ?? null,
        most_affordable: mostAffordable?.restaurant.id ?? null,
      },
      warnings,
      options,
    };
  }

  // --- 4. Curated Meal Collections ---

  private filterForCollection(
    spec: CollectionSpec,
    items: ReadonlyArray<ScoredDishItem>,
    extra: { maxTotal?: number; maxEta?: number; includeIneligible?: boolean },
  ): ScoredDishItem[] {
    const out: ScoredDishItem[] = [];
    for (const item of items) {
      if (!extra.includeIneligible && !item.dish.eligible) continue;
      if (spec.jain_only && !item.dish.jain_friendly) continue;
      if (spec.min_protein_g !== undefined && item.nutrition.protein_g < spec.min_protein_g) continue;
      if (spec.max_calories !== undefined && item.nutrition.calories_kcal > spec.max_calories) continue;
      if (spec.min_rating !== undefined && item.dish.rating < spec.min_rating) continue;
      if (spec.max_total !== undefined && item.dish.estimated_total_with_fees > spec.max_total) continue;
      if (extra.maxTotal !== undefined && item.dish.estimated_total_with_fees > extra.maxTotal) continue;
      if (spec.max_eta !== undefined && item.dish.eta_minutes > spec.max_eta) continue;
      if (extra.maxEta !== undefined && item.dish.eta_minutes > extra.maxEta) continue;
      if (spec.keywords && spec.keywords.length > 0) {
        const text = `${item.dish.name} ${item.restaurant.cuisine}`;
        if (hasAnyKeyword(text, spec.keywords).length === 0) continue;
      }
      out.push(item);
    }

    out.sort((a, b) => {
      if (spec.slug === 'high-protein-fuel') {
        return b.nutrition.protein_per_100_inr - a.nutrition.protein_per_100_inr || b.nutrition.protein_g - a.nutrition.protein_g;
      }
      if (spec.slug === 'under-250-budget') {
        return b.dish.rating - a.dish.rating || a.dish.estimated_total_with_fees - b.dish.estimated_total_with_fees;
      }
      if (spec.slug === 'express-25-min') {
        return a.dish.eta_minutes - b.dish.eta_minutes || b.dish.rating - a.dish.rating;
      }
      if (spec.slug === 'light-and-balanced') {
        return a.nutrition.calories_kcal - b.nutrition.calories_kcal || b.nutrition.protein_g - a.nutrition.protein_g;
      }
      if (spec.late_night_priority) {
        const aLate = a.restaurant.is_late_night ? 1 : 0;
        const bLate = b.restaurant.is_late_night ? 1 : 0;
        if (bLate !== aLate) return bLate - aLate;
      }
      return b.dish.rating - a.dish.rating || b.restaurant.rating - a.restaurant.rating;
    });

    return out;
  }

  private async buildCityDishPool(user: User, city: City, includeIneligible = false) {
    const now = this.now();
    const { restMap, cityDishes } = await this.loadCityCatalog(city);
    const etaCache = new Map<string, { distance_km: number; travel_minutes: number }>();
    const items: ScoredDishItem[] = [];
    let injectionCount = 0;

    for (const d of cityDishes) {
      const r = restMap.get(d.restaurant_id);
      if (!r) continue;
      if (!includeIneligible && !r.is_open) continue;
      let etaBase = etaCache.get(r.id);
      if (!etaBase) {
        const calc = computeEta({ lat: user.lat, lng: user.lng }, r, 0);
        etaBase = { distance_km: calc.distance_km, travel_minutes: calc.travel_minutes };
        etaCache.set(r.id, etaBase);
      }
      const { item, injectionFound } = this.buildDishItem(user, r, d, now, user.diet, etaBase);
      if (injectionFound) injectionCount += 1;
      items.push(item);
    }

    return { items, injectionCount };
  }

  async listCollections(user: User, params: CollectionQueryParams = {}) {
    const city = this.requireSupportedCity(params.city, user.city);
    const [context, pool] = await Promise.all([
      this.resolveContext(user, city, params.weather_override, params.meal_window_override),
      this.buildCityDishPool(user, city, Boolean(params.include_ineligible)),
    ]);

    this.maybeAuditInjection(user, 'list_collections', pool.injectionCount);

    const previewLimit = clamp(Math.round(params.limit ?? 3), 1, 10);
    const summaries = COLLECTION_SPECS.map((spec) => {
      const matched = this.filterForCollection(spec, pool.items, {
        ...(params.max_total !== undefined ? { maxTotal: params.max_total } : {}),
        ...(params.max_eta !== undefined ? { maxEta: params.max_eta } : {}),
        ...(params.include_ineligible !== undefined ? { includeIneligible: params.include_ineligible } : {}),
      });
      const weatherBoosted = spec.weather_boost.includes(context.weather_bucket);
      const windowBoosted = spec.window_boost.includes(context.meal_window);
      const priorityScore = (weatherBoosted ? 2 : 0) + (windowBoosted ? 1 : 0) + (matched.length > 0 ? 1 : -5);

      return {
        slug: spec.slug,
        title: spec.title,
        subtitle: spec.subtitle,
        badge: spec.badge,
        context_boosted: weatherBoosted || windowBoosted,
        available_count: matched.length,
        is_empty_for_profile: matched.length === 0,
        priority_score: priorityScore,
        sample_dishes: matched.slice(0, previewLimit).map((m) => ({
          dish_id: m.dish.id,
          name: m.dish.name,
          restaurant_name: m.restaurant.name,
          estimated_total_with_fees: m.dish.estimated_total_with_fees,
          eta_minutes: m.dish.eta_minutes,
          rating: m.dish.rating,
          protein_g: m.nutrition.protein_g,
          calories_kcal: m.nutrition.calories_kcal,
        })),
      };
    });

    summaries.sort((a, b) => b.priority_score - a.priority_score || b.available_count - a.available_count);

    return {
      context,
      city,
      diet_applied: user.diet,
      collection_count: summaries.length,
      collections: summaries,
    };
  }

  async getCollection(user: User, slugInput: string, params: CollectionQueryParams = {}) {
    const slug = slugInput.trim().toLowerCase();
    const spec = COLLECTION_SPECS.find((c) => c.slug === slug);
    if (!spec) {
      throw new AppError({
        status: 404,
        code: 'COLLECTION_NOT_FOUND',
        message: `Collection "${slug}" not found. Valid slugs: ${COLLECTION_SPECS.map((c) => c.slug).join(', ')}.`,
      });
    }

    const city = this.requireSupportedCity(params.city, user.city);
    const [context, pool] = await Promise.all([
      this.resolveContext(user, city, params.weather_override, params.meal_window_override),
      this.buildCityDishPool(user, city, Boolean(params.include_ineligible)),
    ]);

    this.maybeAuditInjection(user, `get_collection:${spec.slug}`, pool.injectionCount);

    const matched = this.filterForCollection(spec, pool.items, {
      ...(params.max_total !== undefined ? { maxTotal: params.max_total } : {}),
      ...(params.max_eta !== undefined ? { maxEta: params.max_eta } : {}),
      ...(params.include_ineligible !== undefined ? { includeIneligible: params.include_ineligible } : {}),
    });
    const limit = clamp(Math.round(params.limit ?? 12), 1, 40);

    return {
      collection: {
        slug: spec.slug,
        title: spec.title,
        subtitle: spec.subtitle,
        badge: spec.badge,
        context_boosted:
          spec.weather_boost.includes(context.weather_bucket) ||
          spec.window_boost.includes(context.meal_window),
      },
      context,
      city,
      diet_applied: user.diet,
      nutrition_estimated: true as const,
      total_matches: matched.length,
      items: matched.slice(0, limit),
    };
  }
}