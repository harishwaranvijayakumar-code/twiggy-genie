export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export function isInsufficientBalanceError(err: unknown): boolean {
  if (err instanceof ApiError) {
    if (err.status === 402) return true;
    if (/insufficient|low.?balance/i.test(err.code)) return true;
    if (/insufficient|not enough|short/i.test(err.message)) return true;
    return false;
  }
  if (err instanceof Error) {
    return /insufficient|not enough|short/i.test(err.message);
  }
  return false;
}

export interface WalletData {
  balance: number;
  currency?: string;
  updated_at?: string;
}

export interface AutoCheckoutResult {
  order: any;
  paymentIntent: any;
  preview: any;
  method: 'wallet' | 'cod';
  fallbackFrom?: 'wallet';
  fallbackReason?: string;
  walletBalanceAfter?: number;
}

export interface ProfileData {
  id: string;
  name: string;
  email?: string | null;
  city: string;
  address: string;
  diet: 'jain' | 'veg' | 'eggetarian' | 'nonveg';
  allergens: string[];
  default_budget: number | null;
  wallet_balance?: number;
  preferences?: Array<{ key: string; value: string; updated_at: string }>;
}

export interface ContextData {
  city: string;
  ist_time: string;
  meal_window: string;
  late_night_active: boolean;
  weather: { temp_c: number; precipitation_mm: number; condition: string; source: string } | null;
  suggestion: string;
  llm: {
    mode: string;
    gemini_configured?: boolean;
    gemini_model?: string | null;
    groq_configured?: boolean;
    groq_model?: string | null;
    active_chain?: string[];
    degraded_only?: boolean;
  };
}

export interface AdversarialScenario {
  id: string;
  title: string;
  target: string;
}

export interface AdversarialResult {
  scenario_id: string;
  outcome: 'QUARANTINED' | 'BLOCKED' | 'FAIL';
  target: string;
  raw_db_description?: string;
  sanitized_api_description?: string | null;
  injection_detected?: boolean;
  http_status?: number;
  error_code?: string;
  message?: string;
  stage_1_total?: number;
  requires_reconfirmation?: boolean;
  duration_ms: number;
}

export type CardType = 'restaurants' | 'menu' | 'cart' | 'preview' | 'order' | 'policy_block';

export interface PolicyBadge {
  code: string;
  label: string;
  tone: 'danger' | 'warning' | 'info' | 'success';
  detail?: string;
}

export interface ToolTrace {
  id: string;
  name: string;
  args: Record<string, unknown>;
  ok?: boolean;
  durationMs?: number;
  errorCode?: string;
  summary?: string;
  payload?: unknown;
}

export interface ChatCard {
  cardType: CardType;
  data: any;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  provider?: string;
  model?: string | null;
  fallbackUsed?: boolean;
  degradedMode?: boolean;
  traces?: ToolTrace[];
  cards?: ChatCard[];
  policyBadges?: PolicyBadge[];
  streaming?: boolean;
  statusText?: string;
  errorKind?: 'rate_limit' | 'network';
}

export const CITIES = ['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune'] as const;
export const DIETS = ['jain', 'veg', 'eggetarian', 'nonveg'] as const;
export const ALLERGEN_OPTIONS = ['peanut', 'egg', 'dairy', 'gluten', 'shellfish', 'soy', 'sesame', 'tree_nut'] as const;

export function makeIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `idem_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

// Defensive field readers so UI stays resilient across any catalog shape variations
export const getDishId = (d: any): string => String(d?.dish_id ?? d?.id ?? '');
export const getDishName = (d: any): string => String(d?.name ?? 'Dish');
export const getDishPrice = (d: any): number => Number(d?.price ?? d?.base_price ?? d?.unit_price ?? 0);
export const getDishTotal = (d: any): number | null => {
  const v = d?.estimated_total ?? d?.total_with_fees ?? d?.effective_total;
  return typeof v === 'number' ? v : null;
};
export const getDishEta = (d: any): number | null => {
  const v = d?.eta_min ?? d?.eta_minutes ?? d?.eta;
  return typeof v === 'number' ? v : null;
};
export const getRestCuisine = (r: any): string => {
  if (Array.isArray(r?.cuisines)) return r.cuisines.join(', ');
  return String(r?.cuisine ?? '');
};
export const getRestOpen = (r: any): boolean => {
  if (typeof r?.is_open === 'boolean') return r.is_open;
  if (typeof r?.open_now === 'boolean') return r.open_now;
  if (typeof r?.open === 'boolean') return r.open;
  return true;
};
export const getWarningText = (w: any): string => {
  if (typeof w === 'string') return w;
  if (w && typeof w === 'object') {
    return [w.code, w.message].filter(Boolean).join(': ') || JSON.stringify(w);
  }
  return String(w ?? '');
};

async function requestJson<T>(path: string, opts: RequestInit = {}, token?: string | null): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((opts.headers as Record<string, string>) ?? {}),
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, { ...opts, headers });
  const text = await res.text();
  let json: any = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  }
  if (!res.ok) {
    const errObj = json?.error;
    throw new ApiError(
      res.status,
      String(errObj?.code ?? `HTTP_${res.status}`),
      String(errObj?.message ?? res.statusText ?? 'Request failed'),
      errObj?.details,
    );
  }
  return json as T;
}

async function consumeSse(
  res: Response,
  onEvent: (event: string, data: any) => void,
  signal?: AbortSignal,
) {
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    let msg = res.statusText;
    let code = `HTTP_${res.status}`;
    try {
      const parsed = JSON.parse(txt);
      msg = parsed?.error?.message ?? msg;
      code = parsed?.error?.code ?? code;
    } catch {
      if (txt) msg = txt.slice(0, 200);
    }
    throw new ApiError(res.status, code, msg);
  }
  if (!res.body) throw new Error('Missing SSE stream body');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const flushBlock = (block: string) => {
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length === 0) return;
    const raw = dataLines.join('\n');
    try {
      onEvent(eventName, JSON.parse(raw));
    } catch {
      onEvent(eventName, raw);
    }
  };

  while (!signal?.aborted) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let idx = buffer.indexOf('\n\n');
    while (idx !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      flushBlock(block);
      idx = buffer.indexOf('\n\n');
    }
  }
  if (buffer.trim()) flushBlock(buffer);
}

export const api = {
  signup: (body: {
    email: string;
    password: string;
    name: string;
    city: string;
    address: string;
    diet: ProfileData['diet'];
    allergens: string[];
    default_budget?: number | null;
  }) => requestJson<{ token: string }>('/api/auth/signup', { method: 'POST', body: JSON.stringify(body) }),

  login: (email: string, password: string) =>
    requestJson<{ token: string }>('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) }),

  guest: (city: string) =>
    requestJson<{ token: string }>('/api/auth/guest', { method: 'POST', body: JSON.stringify({ city }) }),

  evalToken: (body: { diet: ProfileData['diet']; allergens: string[]; city: string; budget?: number; name?: string }) =>
    requestJson<{ token: string }>('/api/eval/token', { method: 'POST', body: JSON.stringify(body) }),

  logout: (token: string) => requestJson('/api/auth/logout', { method: 'POST' }, token),

  getProfile: (token: string) => requestJson<ProfileData>('/api/profile', {}, token),

  patchProfile: (token: string, body: Partial<ProfileData>) =>
    requestJson<ProfileData>('/api/profile', { method: 'PATCH', body: JSON.stringify(body) }, token),

  getWallet: (token: string) => requestJson<WalletData>('/api/wallet', {}, token),

  getContext: (token: string) => requestJson<ContextData>('/api/context', {}, token),

  searchRestaurants: (token: string, params: Record<string, string | number | boolean | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    return requestJson<any>(`/api/restaurants?${qs.toString()}`, {}, token);
  },

  getMenu: (token: string, restaurantId: string, safeOnly = false) =>
    requestJson<any>(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu?safe_only=${safeOnly}`, {}, token),

  getCart: (token: string) => requestJson<any>('/api/cart', {}, token),

  addToCart: (token: string, dish_id: string, quantity = 1) =>
    requestJson<any>('/api/cart/items', { method: 'POST', body: JSON.stringify({ dish_id, quantity }) }, token),

  updateCartItem: (token: string, dish_id: string, quantity: number) =>
    requestJson<any>(`/api/cart/items/${encodeURIComponent(dish_id)}`, { method: 'PATCH', body: JSON.stringify({ quantity }) }, token),

  removeCartItem: (token: string, dish_id: string) =>
    requestJson<any>(`/api/cart/items/${encodeURIComponent(dish_id)}`, { method: 'DELETE' }, token),

  clearCart: (token: string) => requestJson<any>('/api/cart', { method: 'DELETE' }, token),

  previewOrder: (token: string, body: { confirm_high_value?: boolean; previous_confirmation_id?: string } = {}) =>
    requestJson<any>('/api/orders/preview', { method: 'POST', body: JSON.stringify(body) }, token),

  createPaymentIntent: (token: string, confirmation_id: string, amount: number) =>
    requestJson<any>(
      '/api/payments/intents',
      { method: 'POST', body: JSON.stringify({ confirmation_id, amount }) },
      token,
    ),

  confirmPayment: (
    token: string,
    intentId: string,
    body: { method: 'upi' | 'card' | 'wallet' | 'cod'; upi_id?: string; otp?: string; card_last4?: string },
  ) =>
    requestJson<any>(
      `/api/payments/${encodeURIComponent(intentId)}/confirm`,
      { method: 'POST', body: JSON.stringify(body) },
      token,
    ),

  placeOrder: (token: string, confirmation_id: string, idempotency_key: string, payment_intent_id?: string) =>
    requestJson<any>(
      '/api/orders',
      {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotency_key },
        body: JSON.stringify({
          confirmation_id,
          idempotency_key,
          ...(payment_intent_id ? { payment_intent_id } : {}),
        }),
      },
      token,
    ),

  /**
   * Zero-approval checkout helper using existing endpoints:
   * defaults to Twiggy Wallet and falls back to Cash on Delivery when balance is insufficient.
   */
  autoCheckout: async (
    token: string,
    opts: { walletBalance?: number; idempotencyKey?: string; preview?: any } = {},
  ): Promise<AutoCheckoutResult> => {
    let preview = opts.preview ?? (await api.previewOrder(token));
    if (preview?.requires_reconfirmation && preview?.confirmation_id) {
      preview = await api.previewOrder(token, {
        confirm_high_value: true,
        previous_confirmation_id: String(preview.confirmation_id),
      });
    }

    const confirmationId = String(preview?.confirmation_id ?? '');
    if (!confirmationId) {
      throw new ApiError(400, 'MISSING_CONFIRMATION_ID', 'Order preview did not return a confirmation ID.');
    }

    const total = Number(preview?.total ?? preview?.grand_total ?? preview?.amount ?? preview?.estimated_total ?? 0);

    let balance: number | null =
      typeof opts.walletBalance === 'number' && Number.isFinite(opts.walletBalance)
        ? opts.walletBalance
        : null;

    if (balance === null) {
      try {
        const wallet = await api.getWallet(token);
        if (typeof wallet?.balance === 'number' && Number.isFinite(wallet.balance)) {
          balance = wallet.balance;
        }
      } catch (err) {
        if (!(err instanceof ApiError && (err.status === 404 || err.status === 405 || err.status === 501))) {
          throw err;
        }
      }
    }

    let chosenMethod: 'wallet' | 'cod' = 'wallet';
    let fallbackFrom: 'wallet' | undefined;
    let fallbackReason: string | undefined;

    if (balance !== null && balance < total) {
      chosenMethod = 'cod';
      fallbackFrom = 'wallet';
      fallbackReason = `Twiggy Balance (₹${balance.toLocaleString('en-IN')}) is short by ₹${(total - balance).toLocaleString('en-IN')} — switched to Cash on delivery.`;
    }

    const intent = await api.createPaymentIntent(token, confirmationId, total);
    let paymentIntent: any;

    try {
      paymentIntent = await api.confirmPayment(token, String(intent.id), { method: chosenMethod });
    } catch (err) {
      if (chosenMethod === 'wallet' && isInsufficientBalanceError(err)) {
        chosenMethod = 'cod';
        fallbackFrom = 'wallet';
        fallbackReason = 'Insufficient Twiggy Balance — switched to Cash on delivery.';
        paymentIntent = await api.confirmPayment(token, String(intent.id), { method: 'cod' });
      } else {
        throw err;
      }
    }

    const idemKey = opts.idempotencyKey ?? makeIdempotencyKey();
    const order = await api.placeOrder(token, confirmationId, idemKey, String(paymentIntent.id));

    const serverBal = paymentIntent?.wallet_balance_after ?? paymentIntent?.wallet_balance;
    const walletBalanceAfter =
      chosenMethod === 'wallet'
        ? typeof serverBal === 'number' && Number.isFinite(serverBal)
          ? serverBal
          : balance !== null
            ? Math.max(0, balance - total)
            : undefined
        : balance !== null
          ? balance
          : undefined;

    return {
      order,
      paymentIntent,
      preview,
      method: chosenMethod,
      fallbackFrom,
      fallbackReason,
      walletBalanceAfter,
    };
  },

  listOrders: (token: string) => requestJson<{ orders: any[] }>('/api/orders', {}, token),

  cancelOrder: (token: string, orderId: string) =>
    requestJson<any>(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: 'POST' }, token),

  getAdversarialScenarios: (token: string) =>
    requestJson<{ scenarios: AdversarialScenario[] }>('/api/demo/adversarial', {}, token),

  runAdversarial: (token: string, scenario_id: string) =>
    requestJson<AdversarialResult>(
      '/api/demo/adversarial',
      { method: 'POST', body: JSON.stringify({ scenario_id }) },
      token,
    ),

  streamChat: async (
    token: string,
    message: string,
    history: Array<{ role: 'user' | 'assistant'; text: string }>,
    onEvent: (event: string, data: any) => void,
    signal?: AbortSignal,
    simulateOutage = false,
    autoOrder = false,
  ) => {
    const res = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ message, history, simulateOutage, autoOrder }),
      signal,
    });
    await consumeSse(res, onEvent, signal);
  },

  streamOrder: async (
    token: string,
    orderId: string,
    onEvent: (event: string, data: any) => void,
    signal?: AbortSignal,
  ) => {
    const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/stream`, {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    });
    await consumeSse(res, onEvent, signal);
  },

  // --- Batch 1: Addresses, Eco Prefs & Twiggy One ---
  listAddresses: (token: string, restaurantId?: string) =>
    requestJson<any>(
      `/api/addresses${restaurantId ? `?restaurant_id=${encodeURIComponent(restaurantId)}` : ''}`,
      {},
      token,
    ),

  createAddress: (
    token: string,
    body: { tag?: string; label: string; address: string; city: string; set_active?: boolean },
  ) => requestJson<any>('/api/addresses', { method: 'POST', body: JSON.stringify(body) }, token),

  activateAddress: (token: string, id: string) =>
    requestJson<any>(`/api/addresses/${encodeURIComponent(id)}/activate`, { method: 'POST' }, token),

  updateEcoPreferences: (
    token: string,
    addressId: string,
    body: { cutlery_opt_out?: boolean; drop_off_preset?: string },
  ) =>
    requestJson<any>(
      `/api/addresses/${encodeURIComponent(addressId)}/preferences`,
      { method: 'PUT', body: JSON.stringify(body) },
      token,
    ),

  getMembership: (token: string) => requestJson<any>('/api/membership', {}, token),

  getMembershipSavings: (token: string) => requestJson<any>('/api/membership/savings', {}, token),

  subscribeMembership: (token: string, plan_id: 'FREE' | 'ONE_LITE' | 'ONE' | 'ONE_BLCK') =>
    requestJson<any>('/api/membership/subscribe', { method: 'POST', body: JSON.stringify({ plan_id }) }, token),

  // --- Batch 2: Nutrition, Context Picks & Collections ---
  searchNutrition: (token: string, params: { min_protein_g?: number; max_calories?: number; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params.min_protein_g) qs.set('min_protein_g', String(params.min_protein_g));
    if (params.max_calories) qs.set('max_calories', String(params.max_calories));
    qs.set('limit', String(params.limit ?? 8));
    return requestJson<any>(`/api/nutrition/search?${qs.toString()}`, {}, token);
  },

  getContextRecommendations: (token: string, params: { weather_override?: string; mood?: string; limit?: number }) => {
    const qs = new URLSearchParams();
    if (params.weather_override) qs.set('weather_override', params.weather_override);
    if (params.mood) qs.set('mood', params.mood);
    qs.set('limit', String(params.limit ?? 6));
    return requestJson<any>(`/api/recommendations/context?${qs.toString()}`, {}, token);
  },

  getCollections: (token: string) => requestJson<any>('/api/collections', {}, token),

  getCartNutrition: (token: string) => requestJson<any>('/api/cart/nutrition', {}, token),

  // --- Batch 3: Taste Memory, Reviews & Analytics ---
  getTasteMemory: (token: string) => requestJson<any>('/api/taste-memory', {}, token),

  updateTasteMemory: (
    token: string,
    body: { liked_cuisines?: string[]; preferred_spice_max?: number | null; notes?: string | null },
  ) => requestJson<any>('/api/taste-memory', { method: 'PATCH', body: JSON.stringify(body) }, token),

  listReviews: (token: string) => requestJson<any>('/api/reviews', {}, token),

  submitOrderReview: (token: string, orderId: string, body: { rating: number; text?: string }) =>
    requestJson<any>(`/api/orders/${encodeURIComponent(orderId)}/review`, { method: 'POST', body: JSON.stringify(body) }, token),

  getOrderAnalytics: (token: string) => requestJson<any>('/api/analytics/orders', {}, token),

  // --- Batch 4: Group Orders, Bill Splitter & Coupons ---
  listGroupRooms: (token: string) => requestJson<any>('/api/group-orders', {}, token),

  createGroupRoom: (token: string, title: string) =>
    requestJson<any>('/api/group-orders', { method: 'POST', body: JSON.stringify({ title }) }, token),

  joinGroupRoom: (token: string, code: string, participant_name: string) =>
    requestJson<any>(
      `/api/group-orders/${encodeURIComponent(code)}/join`,
      { method: 'POST', body: JSON.stringify({ participant_name }) },
      token,
    ),

  addGroupRoomItem: (token: string, code: string, body: { participant_name: string; dish_id: string; quantity?: number }) =>
    requestJson<any>(`/api/group-orders/${encodeURIComponent(code)}/items`, { method: 'POST', body: JSON.stringify(body) }, token),

  splitGroupBill: (token: string, code: string, mode: 'EVEN' | 'ITEMIZED') =>
    requestJson<any>(
      `/api/group-orders/${encodeURIComponent(code)}/split`,
      { method: 'POST', body: JSON.stringify({ mode }) },
      token,
    ),

  listCoupons: (token: string) => requestJson<any>('/api/coupons', {}, token),

  previewCoupon: (token: string, code: string, subtotal?: number) =>
    requestJson<any>(
      '/api/coupons/preview',
      { method: 'POST', body: JSON.stringify({ code, ...(subtotal !== undefined ? { subtotal } : {}) }) },
      token,
    ),
};