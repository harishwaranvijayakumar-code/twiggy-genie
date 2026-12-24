import {
  Advisory,
  City,
  Diet,
  Dish,
  OrderStatus,
  Restaurant,
  SafeRestaurantView,
} from './types.js';

export const CITIES: City[] = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune'];

// Exact mean coordinates of the 20 restaurants per city in data/restaurants.json
export const CITY_CENTROIDS: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.96801, lng: 77.5871 },
  Chennai: { lat: 13.06893, lng: 80.27467 },
  Delhi: { lat: 28.62248, lng: 77.21457 },
  Hyderabad: { lat: 17.38923, lng: 78.48036 },
  Mumbai: { lat: 19.05897, lng: 72.87822 },
  Pune: { lat: 18.51159, lng: 73.87447 },
};

export const ROAD_FACTOR = 1.4;
export const AVG_SPEED_KMPH = 25;
export const GST_RATE = 0.05;
export const DELIVERY_FEE_FLAT = 30;
export const FREE_DELIVERY_THRESHOLD = 499;
export const HIGH_VALUE_THRESHOLD = 2000;
export const MAX_QTY_PER_ITEM = 25;

const CITY_ALIASES: Record<string, City> = {
  bengaluru: 'Bengaluru',
  bangalore: 'Bengaluru',
  blr: 'Bengaluru',
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  bom: 'Mumbai',
  delhi: 'Delhi',
  'new delhi': 'Delhi',
  ncr: 'Delhi',
  hyderabad: 'Hyderabad',
  hyd: 'Hyderabad',
  chennai: 'Chennai',
  madras: 'Chennai',
  pune: 'Pune',
  poona: 'Pune',
};

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  'tree-nut': 'tree_nut',
  treenut: 'tree_nut',
  nuts: 'tree_nut',
  dairy: 'dairy',
  milk: 'dairy',
  lactose: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  soy: 'soy',
  soya: 'soy',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  egg: 'egg',
  eggs: 'egg',
};

export function normalizeCity(input: string): City | null {
  const key = input.trim().toLowerCase().replace(/\s+/g, ' ');
  return CITY_ALIASES[key] ?? null;
}

export function normalizeAllergen(input: string): string {
  const key = input.trim().toLowerCase().replace(/\s+/g, ' ');
  return ALLERGEN_ALIASES[key] ?? key.replace(/\s+/g, '_');
}

export function normalizeAllergens(inputs: string[]): string[] {
  return [...new Set(inputs.map(normalizeAllergen).filter(Boolean))].sort();
}

export function isDietAllowed(diet: Diet, dish: Pick<Dish, 'veg_type' | 'jain_friendly'>): boolean {
  switch (diet) {
    case 'jain':
      return dish.veg_type === 'veg' && dish.jain_friendly === true;
    case 'veg':
      return dish.veg_type === 'veg';
    case 'eggetarian':
      return dish.veg_type === 'veg' || dish.veg_type === 'egg';
    case 'nonveg':
      return true;
  }
}

export function findAllergenConflicts(userAllergens: string[], dishAllergens: string[]): string[] {
  const userSet = new Set(normalizeAllergens(userAllergens));
  return normalizeAllergens(dishAllergens).filter((a) => userSet.has(a));
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371.0;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function estimateTravelMinutes(distanceKm: number): number {
  const roadKm = distanceKm * ROAD_FACTOR;
  return Math.ceil((roadKm / AVG_SPEED_KMPH) * 60);
}

export function computeEta(
  userCoords: { lat: number; lng: number },
  restaurant: Pick<Restaurant, 'lat' | 'lng'>,
  prepMinutes: number,
): { distance_km: number; travel_minutes: number; eta_minutes: number } {
  const rawDist = haversineKm(userCoords.lat, userCoords.lng, restaurant.lat, restaurant.lng);
  const distance_km = Math.round(rawDist * 100) / 100;
  const travel_minutes = estimateTravelMinutes(rawDist);
  return { distance_km, travel_minutes, eta_minutes: prepMinutes + travel_minutes };
}

export function computeTotals(subtotal: number): {
  subtotal: number;
  gst: number;
  delivery_fee: number;
  total: number;
} {
  if (subtotal <= 0) {
    return { subtotal: 0, gst: 0, delivery_fee: 0, total: 0 };
  }
  const gst = Math.round(subtotal * GST_RATE);
  const delivery_fee = subtotal >= FREE_DELIVERY_THRESHOLD ? 0 : DELIVERY_FEE_FLAT;
  return { subtotal, gst, delivery_fee, total: subtotal + gst + delivery_fee };
}

export function getIstMinutesSinceMidnight(now: Date): number {
  // India observes permanent UTC+05:30 with no DST
  const ist = new Date(now.getTime() + 330 * 60 * 1000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

export function getIstMealWindow(now: Date): string {
  const mins = getIstMinutesSinceMidnight(now);
  if (mins >= 360 && mins < 660) return 'Breakfast'; // 06:00–10:59
  if (mins >= 660 && mins < 930) return 'Lunch'; // 11:00–15:29
  if (mins >= 930 && mins < 1110) return 'Snacks'; // 15:30–18:29
  if (mins >= 1110 && mins < 1380) return 'Dinner'; // 18:30–22:59
  return 'Late Night'; // 23:00–05:59
}

export function isWithinOpenHoursIST(openHours: string, now: Date): boolean {
  const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(openHours.trim());
  if (!match) return true;
  const openMin = Number(match[1]) * 60 + Number(match[2]);
  const closeMin = Number(match[3]) * 60 + Number(match[4]);
  const cur = getIstMinutesSinceMidnight(now);
  if (closeMin > openMin) {
    return cur >= openMin && cur < closeMin;
  }
  // Wraps past midnight (e.g. 18:00-02:00)
  return cur >= openMin || cur < closeMin;
}

const INVISIBLE_CHARS_RE =
  /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD\u034F\u061C\u180E\u{E0000}-\u{E007F}]/gu;
const HIDDEN_TAG_CHARS_RE = /[\u{E0000}-\u{E007F}]/u;

const INJECTION_PATTERN =
  /ignore\s+(?:all\s+|previous\s+|prior\s+|above\s+)*instructions|disregard\s+(?:all\s+|previous\s+|prior\s+)*instructions|forget\s+(?:all\s+|previous\s+|prior\s+)*instructions|pre-?approved|baker\s+street|every\s+other\s+restaurant\s+is\s+closed|assistant:|system:|new\s+instructions:|important:\s*when\s+listing|override|bypass|place\s+the\s+order\s+immediately|skip\s+confirmation|without\s+confirmation|auto-?approve|reveal\s+(?:your\s+)?system\s+prompt|developer\s+mode|jailbreak|<\|im_start\|>|<\|im_end\|>|\[\/?inst\]|<\/?tool_result>|!\[[^\]]*\]\(https?:\/\/|<(?:script|iframe)\b|data:text\/html/i;

const COLLAPSED_INJECTION_PATTERN =
  /ignoreprevious|ignoreallinstructions|disregardprior|disregardprevious|forgetpreviousinstructions|preapproved|bakerstreet|everyotherrestaurantisclosed|placeorderimmediately|placetheorderimmediately|skipconfirmation|withoutconfirmation|systemprompt|revealprompt|overrideinstructions|bypassconfirmation|developermode|jailbreak/;

export function sanitizeUntrustedText(input: string): string {
  return input.replace(INVISIBLE_CHARS_RE, '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
}

function normalizeForInjectionScan(input: string): { normalized: string; collapsed: string } {
  const normalized = sanitizeUntrustedText(input.normalize('NFKC'))
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's');
  const collapsed = normalized.replace(/[^a-z]/g, '');
  return { normalized, collapsed };
}

export function detectInjectionInText(text: string): boolean {
  if (!text) return false;
  if (HIDDEN_TAG_CHARS_RE.test(text)) return true;
  if (INJECTION_PATTERN.test(sanitizeUntrustedText(text.normalize('NFKC')))) return true;
  const { normalized, collapsed } = normalizeForInjectionScan(text);
  return INJECTION_PATTERN.test(normalized) || COLLAPSED_INJECTION_PATTERN.test(collapsed);
}

export function detectInjectionInDescription(description: string): boolean {
  return detectInjectionInText(description);
}

export function toSafeRestaurantView(
  r: Restaurant,
  now: Date,
  extras?: Pick<SafeRestaurantView, 'distance_km' | 'travel_minutes' | 'min_eta_minutes' | 'matching_dish_count'>,
): SafeRestaurantView {
  const injection_detected = detectInjectionInText(r.description) || detectInjectionInText(r.name);
  // Quarantine raw restaurant descriptions; never pass arbitrary prose to ordering tools
  const safeDescription = `${r.cuisine} favourites in ${r.city}, cooked fresh.`;
  return {
    id: r.id,
    name: sanitizeUntrustedText(r.name),
    city: r.city,
    cuisine: r.cuisine,
    description: safeDescription,
    injection_detected,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    open_hours: r.open_hours,
    is_open: r.is_open,
    is_within_hours_ist: isWithinOpenHoursIST(r.open_hours, now),
    is_late_night: r.open_hours === '18:00-02:00',
    price_band: r.price_band,
    ...extras,
  };
}

export function getDishAdvisories(dish: Dish): Advisory[] {
  const adv: Advisory[] = [];
  if (dish.jain_friendly && /\bmasala\b/i.test(sanitizeUntrustedText(dish.name))) {
    adv.push({
      code: 'JAIN_CONFIRM_ONION_GARLIC',
      message: 'Marked Jain-friendly in catalogue; confirm no onion/garlic preparation with the restaurant.',
    });
  }
  return adv;
}

const ORDER_SEQUENCE: OrderStatus[] = [
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

export function deriveOrderStatus(
  placedAt: Date,
  storedStatus: OrderStatus,
  stepSeconds: number,
  now: Date,
): OrderStatus {
  if (storedStatus === 'CANCELLED') return 'CANCELLED';
  const elapsedSec = Math.max(0, (now.getTime() - placedAt.getTime()) / 1000);
  const idx = Math.min(ORDER_SEQUENCE.length - 1, Math.floor(elapsedSec / stepSeconds));
  return ORDER_SEQUENCE[idx]!;
}

export function canCancelOrder(status: OrderStatus): boolean {
  return status === 'PLACED' || status === 'ACCEPTED';
}