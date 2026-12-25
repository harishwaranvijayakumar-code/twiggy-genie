import { randomBytes } from 'node:crypto';
import {
  detectInjectionInText,
  sanitizeUntrustedText,
} from './domain.js';
import type { AuthenticatedUser, CommerceService } from './service.js';
import { AppError, type OrderRecord, type User } from './types.js';

export type SentimentLabel = 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE';

export type ReviewAspect =
  | 'taste'
  | 'delivery_speed'
  | 'packaging'
  | 'portion'
  | 'value'
  | 'temperature'
  | 'spice';

export type TasteMemoryProfile = {
  preferred_spice_min: number | null;
  preferred_spice_max: number | null;
  liked_cuisines: string[];
  disliked_cuisines: string[];
  liked_ingredients: string[];
  disliked_ingredients: string[];
  favorite_dish_ids: string[];
  notes: string | null;
  updated_at: string;
};

export type OrderReview = {
  id: string;
  order_id: string;
  user_id: string;
  restaurant_id: string;
  restaurant_name: string;
  rating: number; // 1..5
  text: string;
  sentiment: {
    label: SentimentLabel;
    score: number; // -1.0 .. 1.0
    confidence: number; // 0 .. 1
    aspects: ReviewAspect[];
    matched_positive: string[];
    matched_negative: string[];
  };
  created_at: string;
};

export type OrderAnalyticsSummary = {
  total_orders: number;
  completed_or_active_orders: number;
  cancelled_orders: number;
  cancelled_rate_pct: number;
  total_spend_inr: number;
  average_order_value_inr: number;
  highest_order_inr: number;
  total_gst_inr: number;
  total_delivery_fees_inr: number;
  peak_ordering_window_ist: string | null;
  spend_by_month: Array<{ month_key: string; order_count: number; spend_inr: number }>;
  top_cuisines: Array<{ cuisine: string; order_count: number; spend_inr: number }>;
  top_restaurants: Array<{ restaurant_id: string; restaurant_name: string; order_count: number; spend_inr: number }>;
  most_ordered_dishes: Array<{ dish_id: string; name: string; total_quantity: number; spend_inr: number }>;
  recent_sentiment_avg: number | null;
  review_count: number;
};

const POSITIVE_WORDS = [
  'delicious', 'tasty', 'amazing', 'great', 'good', 'fresh', 'hot', 'crispy',
  'perfect', 'fast', 'quick', 'early', 'authentic', 'flavorful', 'flavourful',
  'awesome', 'excellent', 'loved', 'love', 'yummy', 'generous', 'worth', 'value',
  'clean', 'neat', 'spiced', 'tender', 'juicy', 'superb', 'best', 'yum',
] as const;

const NEGATIVE_WORDS = [
  'cold', 'stale', 'late', 'delayed', 'slow', 'bad', 'worst', 'terrible',
  'bland', 'oily', 'soggy', 'salty', 'burnt', 'undercooked', 'raw', 'expensive',
  'overpriced', 'missing', 'spilled', 'leaked', 'small', 'tiny', 'less', 'rude',
  'disappointed', 'disappointing', 'mediocre', 'awful', 'stale', 'watery', 'dry',
] as const;

const NEGATION_WORDS = new Set(['not', 'no', 'never', "wasn't", "weren't", "isn't", "didn't", "don't", 'barely', 'hardly']);

const ASPECT_KEYWORDS: Record<ReviewAspect, ReadonlyArray<string>> = {
  taste: ['taste', 'tasty', 'delicious', 'flavor', 'flavour', 'bland', 'yummy', 'salty', 'sweet', 'fresh', 'burnt', 'dry'],
  delivery_speed: ['delivery', 'fast', 'quick', 'late', 'delayed', 'slow', 'early', 'time', 'eta', 'arrived'],
  packaging: ['packaging', 'pack', 'box', 'spilled', 'leaked', 'neat', 'clean', 'container', 'sealed'],
  portion: ['portion', 'quantity', 'size', 'small', 'tiny', 'generous', 'filling', 'less', 'huge'],
  value: ['price', 'value', 'worth', 'expensive', 'overpriced', 'cheap', 'affordable', 'cost'],
  temperature: ['hot', 'warm', 'cold', 'lukewarm', 'chilled', 'freezing'],
  spice: ['spice', 'spicy', 'mild', 'hot', 'chilli', 'chili', 'pepper', 'fiery'],
};

const MAX_REVIEWS_PER_USER = 200;
const MAX_TASTE_ITEMS = 12;

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function getIstMonthKey(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  return `${year}-${month}`;
}

function getIstHour(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const raw = parts.find((p) => p.type === 'hour')?.value ?? '12';
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed % 24 : 12;
}

function hourToWindowLabel(hour: number): string {
  if (hour >= 5 && hour <= 10) return 'Breakfast (05:00–10:59 IST)';
  if (hour >= 11 && hour <= 15) return 'Lunch (11:00–15:59 IST)';
  if (hour >= 16 && hour <= 18) return 'Evening Snacks (16:00–18:59 IST)';
  if (hour >= 19 && hour <= 22) return 'Dinner (19:00–22:59 IST)';
  return 'Late Night (23:00–04:59 IST)';
}

function sanitizeStringList(
  items: ReadonlyArray<string> | undefined,
  fieldLabel: string,
  userId: string,
  service: CommerceService,
): string[] {
  if (!items) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    if (detectInjectionInText(raw)) {
      service.recordAuditEvent(userId, {
        channel: 'SYSTEM',
        action: `batch3:sanitize_${fieldLabel}`,
        decision: 'BLOCKED',
        code: 'UNSAFE_INPUT',
        reason: `${fieldLabel} rejected by prompt-injection filter.`,
      });
      throw new AppError({
        status: 400,
        code: 'UNSAFE_INPUT',
        message: `${fieldLabel} rejected by safety filter.`,
      });
    }
    const clean = sanitizeUntrustedText(raw).trim().toLowerCase().slice(0, 40);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= MAX_TASTE_ITEMS) break;
    }
  }
  return out;
}

export function analyzeSentiment(text: string, rating: number): OrderReview['sentiment'] {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const posSet = new Set<string>(POSITIVE_WORDS);
  const negSet = new Set<string>(NEGATIVE_WORDS);

  const matchedPos: string[] = [];
  const matchedNeg: string[] = [];
  let lexicalScore = 0;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (!token) continue;
    const prev = i > 0 ? tokens[i - 1] : '';
    const negated = prev !== undefined && NEGATION_WORDS.has(prev);

    if (posSet.has(token)) {
      if (negated) {
        lexicalScore -= 1;
        matchedNeg.push(`not ${token}`);
      } else {
        lexicalScore += 1;
        matchedPos.push(token);
      }
    } else if (negSet.has(token)) {
      if (negated) {
        lexicalScore += 0.6;
        matchedPos.push(`not ${token}`);
      } else {
        lexicalScore -= 1;
        matchedNeg.push(token);
      }
    }
  }

  // Blend star rating (-1..+1) with lexical signal so short reviews stay calibrated.
  const ratingSignal = (rating - 3) / 2; // 1 -> -1, 3 -> 0, 5 -> +1
  const hitCount = matchedPos.length + matchedNeg.length;
  const normalizedLexical = hitCount > 0 ? Math.max(-1, Math.min(1, lexicalScore / Math.max(hitCount, 2))) : 0;

  const combined =
    hitCount > 0 ? round2(ratingSignal * 0.55 + normalizedLexical * 0.45) : round2(ratingSignal);

  let label: SentimentLabel = 'NEUTRAL';
  if (combined >= 0.25) label = 'POSITIVE';
  else if (combined <= -0.25) label = 'NEGATIVE';

  const confidence = round2(Math.min(0.98, 0.55 + hitCount * 0.08 + Math.abs(ratingSignal) * 0.15));

  const aspects: ReviewAspect[] = [];
  const lower = text.toLowerCase();
  for (const [aspect, keywords] of Object.entries(ASPECT_KEYWORDS) as Array<[ReviewAspect, ReadonlyArray<string>]>) {
    if (keywords.some((kw) => lower.includes(kw))) {
      aspects.push(aspect);
    }
  }

  return {
    label,
    score: combined,
    confidence,
    aspects,
    matched_positive: [...new Set(matchedPos)].slice(0, 6),
    matched_negative: [...new Set(matchedNeg)].slice(0, 6),
  };
}

export class Batch3Features {
  private readonly tasteByUser = new Map<string, TasteMemoryProfile>();
  private readonly reviewsByUser = new Map<string, OrderReview[]>();

  constructor(
    private readonly service: CommerceService,
    private readonly now: () => Date,
  ) {}

  // --- 1. Taste Memory Profile ---

  private ensureTaste(userId: string): TasteMemoryProfile {
    let profile = this.tasteByUser.get(userId);
    if (!profile) {
      profile = {
        preferred_spice_min: null,
        preferred_spice_max: null,
        liked_cuisines: [],
        disliked_cuisines: [],
        liked_ingredients: [],
        disliked_ingredients: [],
        favorite_dish_ids: [],
        notes: null,
        updated_at: this.now().toISOString(),
      };
      this.tasteByUser.set(userId, profile);
    }
    return profile;
  }

  getTasteMemory(user: User) {
    const profile = this.ensureTaste(user.id);
    return {
      taste_memory: profile,
      safety_note:
        'Taste memory influences ranking and notes only; it never overrides your diet or allergen guardrails.',
    };
  }

  updateTasteMemory(
    user: AuthenticatedUser,
    patch: {
      preferred_spice_min?: number | null;
      preferred_spice_max?: number | null;
      liked_cuisines?: string[];
      disliked_cuisines?: string[];
      liked_ingredients?: string[];
      disliked_ingredients?: string[];
      favorite_dish_ids?: string[];
      notes?: string | null;
    },
  ) {
    const current = this.ensureTaste(user.id);
    const next: TasteMemoryProfile = {
      ...current,
      updated_at: this.now().toISOString(),
    };

    if (patch.preferred_spice_min !== undefined) {
      next.preferred_spice_min =
        patch.preferred_spice_min === null ? null : Math.min(5, Math.max(0, Math.round(patch.preferred_spice_min)));
    }
    if (patch.preferred_spice_max !== undefined) {
      next.preferred_spice_max =
        patch.preferred_spice_max === null ? null : Math.min(5, Math.max(0, Math.round(patch.preferred_spice_max)));
    }
    if (
      next.preferred_spice_min !== null &&
      next.preferred_spice_max !== null &&
      next.preferred_spice_min > next.preferred_spice_max
    ) {
      throw new AppError({
        status: 400,
        code: 'INVALID_SPICE_RANGE',
        message: 'preferred_spice_min cannot be greater than preferred_spice_max.',
      });
    }

    if (patch.liked_cuisines !== undefined) {
      next.liked_cuisines = sanitizeStringList(patch.liked_cuisines, 'liked_cuisines', user.id, this.service);
    }
    if (patch.disliked_cuisines !== undefined) {
      next.disliked_cuisines = sanitizeStringList(patch.disliked_cuisines, 'disliked_cuisines', user.id, this.service);
    }
    if (patch.liked_ingredients !== undefined) {
      next.liked_ingredients = sanitizeStringList(patch.liked_ingredients, 'liked_ingredients', user.id, this.service);
    }
    if (patch.disliked_ingredients !== undefined) {
      next.disliked_ingredients = sanitizeStringList(patch.disliked_ingredients, 'disliked_ingredients', user.id, this.service);
    }
    if (patch.favorite_dish_ids !== undefined) {
      next.favorite_dish_ids = [...new Set(patch.favorite_dish_ids.map((s) => s.trim().toUpperCase()))]
        .filter((s) => /^D\d{4}$/.test(s))
        .slice(0, MAX_TASTE_ITEMS);
    }
    if (patch.notes !== undefined) {
      if (patch.notes === null) {
        next.notes = null;
      } else {
        if (detectInjectionInText(patch.notes)) {
          this.service.recordAuditEvent(user.id, {
            channel: user.isScopedMcpToken ? 'MCP' : 'REST',
            action: 'update_taste_memory',
            required_scope: 'cart:write',
            token_label: user.tokenLabel,
            decision: 'BLOCKED',
            code: 'UNSAFE_INPUT',
            reason: 'Taste memory notes rejected by prompt-injection filter.',
          });
          throw new AppError({
            status: 400,
            code: 'UNSAFE_INPUT',
            message: 'Taste memory notes rejected by safety filter.',
          });
        }
        next.notes = sanitizeUntrustedText(patch.notes).trim().slice(0, 200) || null;
      }
    }

    this.tasteByUser.set(user.id, next);
    this.service.recordAuditEvent(user.id, {
      channel: user.isScopedMcpToken ? 'MCP' : 'REST',
      action: 'update_taste_memory',
      required_scope: 'cart:write',
      token_label: user.tokenLabel,
      decision: 'PASS',
      reason: 'Updated user taste memory profile.',
    });

    return {
      taste_memory: next,
      safety_note:
        'Taste memory influences ranking and notes only; it never overrides your diet or allergen guardrails.',
    };
  }

  // --- 2. Order Review & Sentiment Analysis ---

  async submitOrderReview(
    user: AuthenticatedUser,
    input: { order_id: string; rating: number; text?: string },
  ) {
    const orderId = input.order_id.trim();
    const order = await this.service.store.getOrderById(orderId, user.id);
    if (!order) {
      throw new AppError({
        status: 404,
        code: 'ORDER_NOT_FOUND',
        message: `Order ${orderId} not found.`,
      });
    }

    const rawText = input.text?.trim() ?? '';
    if (rawText && detectInjectionInText(rawText)) {
      this.service.recordAuditEvent(user.id, {
        channel: user.isScopedMcpToken ? 'MCP' : 'REST',
        action: 'submit_review',
        required_scope: 'cart:write',
        token_label: user.tokenLabel,
        decision: 'BLOCKED',
        code: 'UNSAFE_INPUT',
        reason: 'Review text rejected by prompt-injection filter.',
      });
      throw new AppError({
        status: 400,
        code: 'UNSAFE_INPUT',
        message: 'Review text rejected by safety filter.',
      });
    }
    const cleanText = sanitizeUntrustedText(rawText).trim().slice(0, 400);
    const rating = Math.min(5, Math.max(1, Math.round(input.rating)));
    const sentiment = analyzeSentiment(cleanText, rating);

    const existing = this.reviewsByUser.get(user.id) ?? [];
    const filtered = existing.filter((r) => r.order_id !== order.id);

    const restaurant = await this.service.store.getRestaurant(order.restaurant_id);
    const review: OrderReview = {
      id: `REV-${randomBytes(4).toString('hex').toUpperCase()}`,
      order_id: order.id,
      user_id: user.id,
      restaurant_id: order.restaurant_id,
      restaurant_name: sanitizeUntrustedText(restaurant?.name ?? order.restaurant_id),
      rating,
      text: cleanText,
      sentiment,
      created_at: this.now().toISOString(),
    };

    filtered.unshift(review);
    if (filtered.length > MAX_REVIEWS_PER_USER) {
      filtered.length = MAX_REVIEWS_PER_USER;
    }
    this.reviewsByUser.set(user.id, filtered);

    this.service.recordAuditEvent(user.id, {
      channel: user.isScopedMcpToken ? 'MCP' : 'REST',
      action: 'submit_review',
      required_scope: 'cart:write',
      token_label: user.tokenLabel,
      decision: 'PASS',
      reason: `Logged ${rating}★ review for ${order.id} (${sentiment.label}).`,
    });

    return { review };
  }

  listReviews(user: User, restaurantId?: string) {
    const all = this.reviewsByUser.get(user.id) ?? [];
    const filter = restaurantId?.trim().toUpperCase();
    const filtered = filter ? all.filter((r) => r.restaurant_id.toUpperCase() === filter) : all;

    const avgRating =
      filtered.length > 0 ? round1(filtered.reduce((s, r) => s + r.rating, 0) / filtered.length) : null;
    const avgSentiment =
      filtered.length > 0
        ? round2(filtered.reduce((s, r) => s + r.sentiment.score, 0) / filtered.length)
        : null;

    return {
      total: filtered.length,
      average_rating: avgRating,
      average_sentiment_score: avgSentiment,
      reviews: filtered,
    };
  }

  // --- 3. Personal Order & Spend Analytics ---

  async getOrderAnalytics(user: User): Promise<OrderAnalyticsSummary> {
    const orders: OrderRecord[] = await this.service.store.listOrdersByUser(user.id);
    const reviews = this.reviewsByUser.get(user.id) ?? [];

    const totalOrders = orders.length;
    const cancelledOrders = orders.filter((o) => o.status === 'CANCELLED').length;
    const activeOrCompleted = orders.filter((o) => o.status !== 'CANCELLED');

    let totalSpend = 0;
    let highestOrder = 0;
    let totalGst = 0;
    let totalDeliveryFees = 0;

    const monthMap = new Map<string, { order_count: number; spend_inr: number }>();
    const restMap = new Map<string, { restaurant_name: string; order_count: number; spend_inr: number }>();
    const dishMap = new Map<string, { name: string; total_quantity: number; spend_inr: number }>();
    const windowCounts = new Map<string, number>();

    const uniqueRestIds = [...new Set(activeOrCompleted.map((o) => o.restaurant_id))];
    const cuisineByRest = new Map<string, string>();
    const restNameById = new Map<string, string>();
    for (const rid of uniqueRestIds) {
      const r = await this.service.store.getRestaurant(rid);
      if (r) {
        cuisineByRest.set(rid, r.cuisine);
        restNameById.set(rid, sanitizeUntrustedText(r.name));
      }
    }
    const cuisineMap = new Map<string, { order_count: number; spend_inr: number }>();

    for (const o of activeOrCompleted) {
      totalSpend += o.total;
      if (o.total > highestOrder) highestOrder = o.total;
      totalGst += o.gst;
      totalDeliveryFees += o.delivery_fee;

      const mKey = getIstMonthKey(o.placed_at);
      const mEntry = monthMap.get(mKey) ?? { order_count: 0, spend_inr: 0 };
      mEntry.order_count += 1;
      mEntry.spend_inr = round2(mEntry.spend_inr + o.total);
      monthMap.set(mKey, mEntry);

      const winLabel = hourToWindowLabel(getIstHour(o.placed_at));
      windowCounts.set(winLabel, (windowCounts.get(winLabel) ?? 0) + 1);

      const rEntry = restMap.get(o.restaurant_id) ?? {
        restaurant_name: restNameById.get(o.restaurant_id) ?? o.restaurant_id,
        order_count: 0,
        spend_inr: 0,
      };
      rEntry.order_count += 1;
      rEntry.spend_inr = round2(rEntry.spend_inr + o.total);
      restMap.set(o.restaurant_id, rEntry);

      const cuisine = cuisineByRest.get(o.restaurant_id) ?? 'Other';
      const cEntry = cuisineMap.get(cuisine) ?? { order_count: 0, spend_inr: 0 };
      cEntry.order_count += 1;
      cEntry.spend_inr = round2(cEntry.spend_inr + o.total);
      cuisineMap.set(cuisine, cEntry);

      for (const item of o.items) {
        const dEntry = dishMap.get(item.dish_id) ?? {
          name: sanitizeUntrustedText(item.name),
          total_quantity: 0,
          spend_inr: 0,
        };
        dEntry.total_quantity += item.quantity;
        dEntry.spend_inr = round2(dEntry.spend_inr + item.line_total);
        dishMap.set(item.dish_id, dEntry);
      }
    }

    let peakWindow: string | null = null;
    let peakCount = 0;
    for (const [label, count] of windowCounts.entries()) {
      if (count > peakCount) {
        peakCount = count;
        peakWindow = label;
      }
    }

    const spendByMonth = [...monthMap.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([month_key, v]) => ({ month_key, ...v }));

    const topCuisines = [...cuisineMap.entries()]
      .map(([cuisine, v]) => ({ cuisine, ...v }))
      .sort((a, b) => b.order_count - a.order_count || b.spend_inr - a.spend_inr)
      .slice(0, 5);

    const topRestaurants = [...restMap.entries()]
      .map(([restaurant_id, v]) => ({ restaurant_id, ...v }))
      .sort((a, b) => b.order_count - a.order_count || b.spend_inr - a.spend_inr)
      .slice(0, 5);

    const mostOrderedDishes = [...dishMap.entries()]
      .map(([dish_id, v]) => ({ dish_id, ...v }))
      .sort((a, b) => b.total_quantity - a.total_quantity || b.spend_inr - a.spend_inr)
      .slice(0, 5);

    const recentSentimentAvg =
      reviews.length > 0
        ? round2(reviews.reduce((s, r) => s + r.sentiment.score, 0) / reviews.length)
        : null;

    return {
      total_orders: totalOrders,
      completed_or_active_orders: activeOrCompleted.length,
      cancelled_orders: cancelledOrders,
      cancelled_rate_pct: totalOrders > 0 ? round1((cancelledOrders / totalOrders) * 100) : 0,
      total_spend_inr: round2(totalSpend),
      average_order_value_inr: activeOrCompleted.length > 0 ? round2(totalSpend / activeOrCompleted.length) : 0,
      highest_order_inr: round2(highestOrder),
      total_gst_inr: round2(totalGst),
      total_delivery_fees_inr: round2(totalDeliveryFees),
      peak_ordering_window_ist: peakWindow,
      spend_by_month: spendByMonth,
      top_cuisines: topCuisines,
      top_restaurants: topRestaurants,
      most_ordered_dishes: mostOrderedDishes,
      recent_sentiment_avg: recentSentimentAvg,
      review_count: reviews.length,
    };
  }
}