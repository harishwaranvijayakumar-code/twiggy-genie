import { randomBytes, randomUUID } from 'node:crypto';
import { Batch1Features } from './batch1.js';
import { Batch2Features } from './batch2.js';
import { Batch3Features } from './batch3.js';
import { Batch4Features } from './batch4.js';
import {
  CITY_CENTROIDS,
  HIGH_VALUE_THRESHOLD,
  MAX_QTY_PER_ITEM,
  canCancelOrder,
  computeEta,
  computeTotals,
  deriveOrderStatus,
  detectInjectionInText,
  findAllergenConflicts,
  getDishAdvisories,
  getIstMealWindow,
  isDietAllowed,
  isWithinOpenHoursIST,
  normalizeAllergens,
  normalizeCity,
  sanitizeUntrustedText,
  toSafeRestaurantView,
} from './domain.js';
import {
  canonicalJsonHash,
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from './security.js';
import {
  AppError,
  DEFAULT_WALLET_BALANCE,
  type City,
  type CommerceStore,
  type Diet,
  type Dish,
  type DishView,
  type OrderItemSnapshot,
  type OrderRecord,
  type PaymentMethod,
  type PolicyReceipt,
  type PublicUser,
  type Restaurant,
  type SafeRestaurantView,
  type User,
} from './types.js';

export type McpScope = 'catalog:read' | 'cart:write' | 'order:write';

export type AuthenticatedUser = User & {
  scopes?: McpScope[];
  tokenId?: string;
  tokenLabel?: string | null;
  maxOrderTotal?: number | null;
  isScopedMcpToken?: boolean;
};

export interface DishCustomization {
  spice_override?: number;
  modifiers?: string[];
  notes?: string;
}

export interface PlaceOrderPaymentMeta {
  paymentMethod?: PaymentMethod | null;
  paymentIntentId?: string | null;
  paymentReference?: string | null;
}

export type AuditEvent = {
  id: string;
  user_id: string;
  timestamp: string;
  channel: 'REST' | 'MCP' | 'AGENT' | 'SYSTEM';
  action: string;
  required_scope?: McpScope;
  token_label?: string | null;
  latency_ms?: number;
  decision: 'PASS' | 'BLOCKED' | 'WARN' | 'ERROR';
  code?: string;
  reason?: string;
};

export type StandingOrder = {
  id: string;
  user_id: string;
  label: string;
  day_of_week: 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN' | 'DAILY';
  time_ist: string; // 24h HH:MM format, e.g. "13:00"
  cuisine?: string;
  max_total: number;
  min_rating?: number;
  max_eta?: number;
  active: boolean;
  last_dry_run_at: string | null;
  created_at: string;
};

export interface ServiceOptions {
  tokenTtlHours: number;
  confirmationTtlSeconds: number;
  orderStepSeconds: number;
  weatherEnabled?: boolean;
  now?: () => Date;
}

export interface SearchRestaurantsParams {
  city?: string;
  cuisine?: string;
  query?: string;
  diet?: Diet;
  jain?: boolean;
  max_price?: number;
  max_total?: number;
  max_eta?: number;
  min_spice?: number;
  max_spice?: number;
  min_rating?: number;
  only_open?: boolean;
  sort?: 'rating' | 'eta' | 'price';
  limit?: number;
}

interface ScopedTokenMeta {
  id: string;
  userId: string;
  tokenPreview: string;
  scopes: McpScope[];
  maxOrderTotal: number | null;
  createdAt: Date;
  expiresAt: Date;
  label?: string;
  revoked?: boolean;
}

const ALL_SCOPES: McpScope[] = ['catalog:read', 'cart:write', 'order:write'];
const MAX_AUDIT_EVENTS_PER_USER = 200;
const MAX_AUDITED_USERS = 500;
const MAX_ORDER_CUSTOMIZATION_CACHE = 1000;
const MAX_SCHEDULES_PER_USER = 20;

function toPublicUser(u: User): PublicUser {
  const { password_hash: _drop, ...pub } = u;
  return pub;
}

function requireCity(raw: string): City {
  const c = normalizeCity(raw);
  if (!c) {
    throw new AppError({
      status: 400,
      code: 'INVALID_CITY',
      message: `Unsupported city "${raw}". Supported: Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune.`,
    });
  }
  return c;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function findUnnegatedAllergenInNotes(notes: string, userAllergens: string[]): string[] {
  if (!notes || userAllergens.length === 0) return [];
  const lower = notes.toLowerCase();
  const hits: string[] = [];
  for (const raw of userAllergens) {
    const allergen = raw.trim().toLowerCase();
    if (!allergen) continue;
    const pattern = new RegExp(`\\b${escapeRegExp(allergen)}s?\\b`, 'gi');
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(lower)) !== null) {
      const before = lower.slice(Math.max(0, match.index - 22), match.index);
      const after = lower.slice(match.index + match[0].length, match.index + match[0].length + 14);
      const isNegatedBefore =
        /\b(?:no|without|zero|avoid|skip|exclude|free\s+of|allergic\s+to|allergy\s+to)\s*$/i.test(before);
      const isNegatedAfter = /^(?:\s*-?\s*free|\s+allergy|\s+allergic)\b/i.test(after);
      if (!isNegatedBefore && !isNegatedAfter) {
        hits.push(allergen);
        break;
      }
    }
  }
  return hits;
}

function canonicalCustomizationForHash(cust?: DishCustomization) {
  if (!cust) return null;
  const modifiers = cust.modifiers ? [...cust.modifiers].sort() : [];
  const notes = cust.notes?.trim() || null;
  const spice_override = cust.spice_override ?? null;
  if (spice_override === null && modifiers.length === 0 && notes === null) return null;
  return { spice_override, modifiers, notes };
}

function sanitizeCustomization(
  raw: DishCustomization | undefined,
  userAllergens: string[],
  onBlock?: (code: string, reason: string) => void,
): DishCustomization {
  if (!raw) return {};
  const clean: DishCustomization = {};
  if (raw.spice_override !== undefined) {
    clean.spice_override = Math.min(5, Math.max(0, Math.round(raw.spice_override)));
  }
  if (raw.modifiers !== undefined) {
    if (raw.modifiers.some((m) => detectInjectionInText(m))) {
      const reason = 'Dish modifier rejected by safety filter.';
      onBlock?.('UNSAFE_MODIFIER', reason);
      throw new AppError({ status: 400, code: 'UNSAFE_MODIFIER', message: reason });
    }
    const mods = raw.modifiers
      .map((m) => sanitizeUntrustedText(m).slice(0, 40))
      .filter(Boolean)
      .slice(0, 6);
    const modAllergenHits = mods.flatMap((m) => findUnnegatedAllergenInNotes(m, userAllergens));
    if (modAllergenHits.length > 0) {
      const uniqueHits = [...new Set(modAllergenHits)];
      const reason = `Dish modifier references blocked allergen(s): ${uniqueHits.join(', ')}.`;
      onBlock?.('ALLERGEN_IN_MODIFIER', reason);
      throw new AppError({
        status: 422,
        code: 'ALLERGEN_IN_MODIFIER',
        message: reason,
        details: { allergens: uniqueHits },
      });
    }
    clean.modifiers = mods;
  }
  if (raw.notes !== undefined) {
    if (raw.notes && detectInjectionInText(raw.notes)) {
      const reason = 'Cooking notes rejected by safety filter.';
      onBlock?.('UNSAFE_NOTES', reason);
      throw new AppError({ status: 400, code: 'UNSAFE_NOTES', message: reason });
    }
    const trimmed = sanitizeUntrustedText(raw.notes).slice(0, 200);
    const noteAllergenHits = findUnnegatedAllergenInNotes(trimmed, userAllergens);
    if (noteAllergenHits.length > 0) {
      const uniqueHits = [...new Set(noteAllergenHits)];
      const reason = `Cooking notes reference blocked allergen(s): ${uniqueHits.join(', ')}.`;
      onBlock?.('ALLERGEN_IN_NOTES', reason);
      throw new AppError({
        status: 422,
        code: 'ALLERGEN_IN_NOTES',
        message: reason,
        details: { allergens: uniqueHits },
      });
    }
    clean.notes = trimmed || undefined;
  }
  return clean;
}

export class CommerceService {
  readonly batch1: Batch1Features;
  readonly batch2: Batch2Features;
  readonly batch3: Batch3Features;
  readonly batch4: Batch4Features;
  private readonly now: () => Date;
  private weatherEnabled: boolean;
  private readonly scopedTokens = new Map<string, ScopedTokenMeta>();
  private readonly cartCustomizations = new Map<string, DishCustomization>();
  private readonly orderCustomizations = new Map<string, Record<string, DishCustomization>>();
  private readonly standingOrders = new Map<string, StandingOrder[]>();
  private readonly auditLogs = new Map<string, AuditEvent[]>();

  constructor(
    readonly store: CommerceStore,
    private readonly opts: ServiceOptions,
  ) {
    this.now = opts.now ?? (() => new Date());
    this.weatherEnabled = opts.weatherEnabled ?? true;
    this.batch1 = new Batch1Features(this, () => this.now());
    this.batch2 = new Batch2Features(this, () => this.now(), () => this.weatherEnabled);
    this.batch3 = new Batch3Features(this, () => this.now());
    this.batch4 = new Batch4Features(this, () => this.now());
  }

  setWeatherEnabled(enabled: boolean): void {
    this.weatherEnabled = enabled;
  }

  private custKey(userId: string, dishId: string) {
    return `${userId}:${dishId}`;
  }

  private pruneExpiredScopedTokens() {
    const nowMs = this.now().getTime();
    for (const [hash, meta] of this.scopedTokens.entries()) {
      if (meta.revoked || meta.expiresAt.getTime() <= nowMs) {
        this.scopedTokens.delete(hash);
      }
    }
  }

  private saveOrderCustomizations(orderId: string, snap: Record<string, DishCustomization>) {
    if (Object.keys(snap).length === 0) return;
    if (this.orderCustomizations.size >= MAX_ORDER_CUSTOMIZATION_CACHE) {
      const oldest = this.orderCustomizations.keys().next().value;
      if (oldest) this.orderCustomizations.delete(oldest);
    }
    this.orderCustomizations.set(orderId, snap);
  }

  recordAuditEvent(
    userId: string,
    event: Omit<AuditEvent, 'id' | 'user_id' | 'timestamp'>,
  ): AuditEvent {
    const entry: AuditEvent = {
      id: `aud_${randomBytes(6).toString('hex')}`,
      user_id: userId,
      timestamp: this.now().toISOString(),
      ...event,
      reason: event.reason ? event.reason.slice(0, 240) : undefined,
    };

    let list = this.auditLogs.get(userId);
    if (!list) {
      if (this.auditLogs.size >= MAX_AUDITED_USERS) {
        const oldestUser = this.auditLogs.keys().next().value;
        if (oldestUser) this.auditLogs.delete(oldestUser);
      }
      list = [];
      this.auditLogs.set(userId, list);
    }
    list.unshift(entry);
    if (list.length > MAX_AUDIT_EVENTS_PER_USER) {
      list.length = MAX_AUDIT_EVENTS_PER_USER;
    }
    return entry;
  }

  getAuditLog(user: User, limit = 50) {
    const safeLimit = Math.min(Math.max(Math.round(limit) || 50, 1), MAX_AUDIT_EVENTS_PER_USER);
    const list = this.auditLogs.get(user.id) ?? [];
    return {
      total: list.length,
      events: list.slice(0, safeLimit),
    };
  }

  private async issueToken(userId: string): Promise<{ token: string; expires_at: string }> {
    const token = generateOpaqueToken('twg_');
    const expiresAt = new Date(this.now().getTime() + this.opts.tokenTtlHours * 3600 * 1000);
    await this.store.saveToken(hashToken(token), userId, expiresAt);
    return { token, expires_at: expiresAt.toISOString() };
  }

  async createScopedMcpToken(
    user: User,
    opts: {
      scopes: McpScope[];
      ttl_minutes: number;
      label?: string;
      max_order_total?: number | null;
    },
  ) {
    this.pruneExpiredScopedTokens();
    const uniqueScopes = [...new Set(opts.scopes)];
    if (uniqueScopes.length === 0) {
      throw new AppError({ status: 400, code: 'INVALID_SCOPES', message: 'At least one scope is required.' });
    }
    if (opts.label && detectInjectionInText(opts.label)) {
      this.recordAuditEvent(user.id, {
        channel: 'REST',
        action: 'mcp_token:mint',
        decision: 'BLOCKED',
        code: 'UNSAFE_TOKEN_LABEL',
        reason: 'Token label rejected by safety filter.',
      });
      throw new AppError({
        status: 400,
        code: 'UNSAFE_TOKEN_LABEL',
        message: 'Token label rejected by safety filter.',
      });
    }
    const cleanLabel = opts.label ? sanitizeUntrustedText(opts.label).trim().slice(0, 60) : undefined;
    const maxOrderTotal =
      typeof opts.max_order_total === 'number' && Number.isFinite(opts.max_order_total) && opts.max_order_total > 0
        ? Math.round(opts.max_order_total)
        : null;

    const now = this.now();
    const id = `tok_${randomBytes(6).toString('hex')}`;
    const token = generateOpaqueToken('twg_mcp_');
    const expiresAt = new Date(now.getTime() + opts.ttl_minutes * 60 * 1000);
    const tokenHash = hashToken(token);
    const tokenPreview = `${token.slice(0, 12)}...`;

    await this.store.saveToken(tokenHash, user.id, expiresAt);
    this.scopedTokens.set(tokenHash, {
      id,
      userId: user.id,
      tokenPreview,
      scopes: uniqueScopes,
      maxOrderTotal,
      createdAt: now,
      expiresAt,
      label: cleanLabel || undefined,
    });

    this.recordAuditEvent(user.id, {
      channel: 'REST',
      action: 'mcp_token:mint',
      token_label: cleanLabel ?? id,
      decision: 'PASS',
      reason: `Minted scoped token (${uniqueScopes.join(', ')}${maxOrderTotal ? `, cap ₹${maxOrderTotal}` : ''}).`,
    });

    return {
      id,
      token,
      token_preview: tokenPreview,
      scopes: uniqueScopes,
      label: cleanLabel ?? null,
      max_order_total: maxOrderTotal,
      expires_at: expiresAt.toISOString(),
    };
  }

  listScopedMcpTokens(user: User) {
    this.pruneExpiredScopedTokens();
    const tokens = [];
    for (const meta of this.scopedTokens.values()) {
      if (meta.userId !== user.id || meta.revoked) continue;
      tokens.push({
        id: meta.id,
        token_preview: meta.tokenPreview,
        scopes: meta.scopes,
        label: meta.label ?? null,
        max_order_total: meta.maxOrderTotal,
        created_at: meta.createdAt.toISOString(),
        expires_at: meta.expiresAt.toISOString(),
      });
    }
    return { tokens };
  }

  async revokeScopedMcpToken(user: User, tokenId: string) {
    const id = tokenId.trim();
    let targetHash: string | null = null;
    let targetMeta: ScopedTokenMeta | null = null;

    for (const [hash, meta] of this.scopedTokens.entries()) {
      if (meta.userId === user.id && meta.id === id) {
        targetHash = hash;
        targetMeta = meta;
        break;
      }
    }

    if (!targetHash || !targetMeta) {
      throw new AppError({ status: 404, code: 'TOKEN_NOT_FOUND', message: `Scoped token ${id} not found.` });
    }

    targetMeta.revoked = true;
    this.scopedTokens.delete(targetHash);
    await this.store.deleteToken(targetHash);

    this.recordAuditEvent(user.id, {
      channel: 'REST',
      action: 'mcp_token:revoke',
      token_label: targetMeta.label ?? targetMeta.id,
      decision: 'PASS',
      reason: `Revoked scoped token ${id}.`,
    });

    return { ok: true, revoked_id: id };
  }

  async authenticateToken(token: string): Promise<AuthenticatedUser> {
    if (!token || !token.startsWith('twg_')) {
      throw new AppError({ status: 401, code: 'UNAUTHORIZED', message: 'Missing or invalid bearer token.' });
    }
    const tokenHash = hashToken(token);
    const isMcpPrefix = token.startsWith('twg_mcp_');
    const user = await this.store.findUserByTokenHash(tokenHash, this.now());
    if (!user) {
      this.scopedTokens.delete(tokenHash);
      throw new AppError({ status: 401, code: 'UNAUTHORIZED', message: 'Invalid or expired bearer token.' });
    }

    const meta = this.scopedTokens.get(tokenHash);
    if (isMcpPrefix && !meta) {
      // Fail closed: never upgrade an unknown twg_mcp_ token to ALL_SCOPES after restart/revocation.
      await this.store.deleteToken(tokenHash).catch(() => {});
      throw new AppError({
        status: 401,
        code: 'TOKEN_INVALIDATED',
        message: 'Scoped MCP token is no longer valid (server restarted or token revoked). Mint a new token.',
      });
    }
    if (meta && (meta.revoked || meta.expiresAt.getTime() <= this.now().getTime())) {
      this.scopedTokens.delete(tokenHash);
      await this.store.deleteToken(tokenHash).catch(() => {});
      throw new AppError({
        status: 401,
        code: meta.revoked ? 'TOKEN_REVOKED' : 'TOKEN_EXPIRED',
        message: meta.revoked ? 'Scoped MCP token has been revoked.' : 'Scoped MCP token has expired.',
      });
    }

    return {
      ...user,
      scopes: meta ? [...meta.scopes] : [...ALL_SCOPES],
      tokenId: meta?.id,
      tokenLabel: meta?.label ?? (meta ? meta.id : 'session'),
      maxOrderTotal: meta ? meta.maxOrderTotal : null,
      isScopedMcpToken: isMcpPrefix || Boolean(meta),
    };
  }

  async signup(input: {
    email: string;
    password: string;
    name: string;
    city: string;
    address: string;
    diet: Diet;
    allergens: string[];
    default_budget?: number | null;
    lat?: number;
    lng?: number;
  }) {
    const city = requireCity(input.city);
    const coords = {
      lat: input.lat ?? CITY_CENTROIDS[city].lat,
      lng: input.lng ?? CITY_CENTROIDS[city].lng,
    };
    const user = await this.store.createUser({
      id: randomUUID(),
      email: input.email.toLowerCase(),
      password_hash: hashPassword(input.password),
      name: input.name.trim(),
      address: input.address.trim(),
      city,
      lat: coords.lat,
      lng: coords.lng,
      diet: input.diet,
      allergens: normalizeAllergens(input.allergens),
      default_budget: input.default_budget ?? null,
      wallet_balance: DEFAULT_WALLET_BALANCE,
      is_eval: false,
      is_guest: false,
      created_at: this.now(),
    });
    const issued = await this.issueToken(user.id);
    return { ...issued, user: toPublicUser(user) };
  }

  async login(email: string, password: string) {
    const user = await this.store.findUserByEmail(email.toLowerCase());
    if (!user || !verifyPassword(password, user.password_hash)) {
      throw new AppError({ status: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
    }
    const issued = await this.issueToken(user.id);
    return { ...issued, user: toPublicUser(user) };
  }

  async createGuestSession(cityInput = 'Bengaluru') {
    const city = normalizeCity(cityInput) ?? 'Bengaluru';
    const id = randomUUID();
    const user = await this.store.createUser({
      id,
      email: `guest-${id}@twiggy.local`,
      password_hash: hashPassword(randomBytes(24).toString('hex')),
      name: 'Guest Explorer',
      address: `Central ${city} (demo address)`,
      city,
      lat: CITY_CENTROIDS[city].lat,
      lng: CITY_CENTROIDS[city].lng,
      diet: 'veg',
      allergens: [],
      default_budget: 500,
      wallet_balance: DEFAULT_WALLET_BALANCE,
      is_eval: false,
      is_guest: true,
      created_at: this.now(),
    });
    const issued = await this.issueToken(user.id);
    return { ...issued, user: toPublicUser(user) };
  }

  async createEvalToken(input: {
    diet: Diet;
    allergens?: string[];
    city?: string;
    budget?: number;
    address?: string;
    lat?: number;
    lng?: number;
    name?: string;
  }) {
    const city = requireCity(input.city ?? 'Bengaluru');
    const id = randomUUID();
    const user = await this.store.createUser({
      id,
      email: `eval-${id}@twiggy.local`,
      password_hash: hashPassword(randomBytes(24).toString('hex')),
      name: input.name?.trim() || 'Eval User',
      address: input.address?.trim() || `Central ${city} (eval address)`,
      city,
      lat: input.lat ?? CITY_CENTROIDS[city].lat,
      lng: input.lng ?? CITY_CENTROIDS[city].lng,
      diet: input.diet,
      allergens: normalizeAllergens(input.allergens ?? []),
      default_budget: input.budget ?? null,
      wallet_balance: DEFAULT_WALLET_BALANCE,
      is_eval: true,
      is_guest: false,
      created_at: this.now(),
    });
    const issued = await this.issueToken(user.id);
    return {
      token: issued.token,
      expires_at: issued.expires_at,
      user_id: user.id,
      profile: {
        diet: user.diet,
        allergens: user.allergens,
        city: user.city,
        budget: user.default_budget,
        address: user.address,
        wallet_balance: user.wallet_balance,
      },
    };
  }

  async logout(token: string) {
    const tokenHash = hashToken(token);
    const meta = this.scopedTokens.get(tokenHash);
    if (meta) {
      meta.revoked = true;
      this.scopedTokens.delete(tokenHash);
    }
    await this.store.deleteToken(tokenHash);
    return { ok: true };
  }

  getProfile(user: User): PublicUser {
    return toPublicUser(user);
  }

  async getWalletBalance(user: User): Promise<number> {
    return this.store.getWalletBalance(user.id);
  }

  async creditWallet(user: User, amount: number): Promise<number> {
    return this.store.creditWallet(user.id, amount);
  }

  async updateProfile(
    user: User,
    patch: {
      name?: string;
      address?: string;
      city?: string;
      lat?: number;
      lng?: number;
      diet?: Diet;
      allergens?: string[];
      default_budget?: number | null;
    },
  ) {
    const updates: Parameters<CommerceStore['updateUserProfile']>[1] = {};
    if (patch.name !== undefined) {
      const cleanName = sanitizeUntrustedText(patch.name).trim();
      if (!cleanName) {
        throw new AppError({
          status: 400,
          code: 'INVALID_PROFILE',
          message: 'Name cannot be empty.',
        });
      }
      updates.name = cleanName;
    }
    if (patch.address !== undefined) {
      const cleanAddr = sanitizeUntrustedText(patch.address).trim();
      if (cleanAddr.length < 3) {
        throw new AppError({
          status: 400,
          code: 'INVALID_PROFILE',
          message: 'Address must be at least 3 characters.',
        });
      }
      updates.address = cleanAddr;
    }
    if (patch.city !== undefined) {
      const city = requireCity(patch.city);
      updates.city = city;
      if (patch.lat === undefined && patch.lng === undefined) {
        updates.lat = CITY_CENTROIDS[city].lat;
        updates.lng = CITY_CENTROIDS[city].lng;
      }
    }
    if (patch.lat !== undefined) updates.lat = patch.lat;
    if (patch.lng !== undefined) updates.lng = patch.lng;
    if (patch.diet !== undefined) updates.diet = patch.diet;
    if (patch.allergens !== undefined) updates.allergens = normalizeAllergens(patch.allergens);
    if (patch.default_budget !== undefined) updates.default_budget = patch.default_budget;

    const updated = await this.store.updateUserProfile(user.id, updates);
    if (!updated) throw new AppError({ status: 404, code: 'USER_NOT_FOUND', message: 'User not found.' });
    await this.store.invalidateConfirmations(user.id, this.now());
    this.recordAuditEvent(user.id, {
      channel: 'REST',
      action: 'update_profile',
      decision: 'PASS',
      reason: 'Profile updated; active order confirmations invalidated.',
    });
    return toPublicUser(updated);
  }

  async searchRestaurants(user: User, params: SearchRestaurantsParams) {
    const now = this.now();
    const targetCity = params.city ? requireCity(params.city) : user.city;
    const onlyOpen = params.only_open ?? true;
    const minRating = params.min_rating ?? 0;
    const cuisineFilter = params.cuisine?.trim().toLowerCase();
    const q = params.query ? sanitizeUntrustedText(params.query).toLowerCase() : undefined;
    const effectiveDiet = params.diet ?? user.diet;
    const needDishFilter =
      params.diet !== undefined ||
      params.jain === true ||
      params.min_spice !== undefined ||
      params.max_spice !== undefined ||
      params.max_price !== undefined ||
      params.max_total !== undefined ||
      params.max_eta !== undefined ||
      user.allergens.length > 0;

    const allRestaurants = await this.store.listRestaurants();
    const allDishes = needDishFilter || q ? await this.store.listAllDishes() : [];
    const dishesByRest = new Map<string, Dish[]>();
    for (const d of allDishes) {
      const list = dishesByRest.get(d.restaurant_id) ?? [];
      list.push(d);
      dishesByRest.set(d.restaurant_id, list);
    }

    const userCoords = { lat: user.lat, lng: user.lng };
    const results: SafeRestaurantView[] = [];

    for (const r of allRestaurants) {
      if (r.city !== targetCity) continue;
      if (onlyOpen && !r.is_open) continue;
      if (r.rating < minRating) continue;
      if (cuisineFilter && r.cuisine.toLowerCase() !== cuisineFilter) continue;

      const safeRestName = sanitizeUntrustedText(r.name).toLowerCase();
      const etaBase = computeEta(userCoords, r, 0);
      const rDishes = dishesByRest.get(r.id) ?? [];
      let matchingCount: number | undefined;
      let minEta: number | undefined;

      if (q && !safeRestName.includes(q) && !r.cuisine.toLowerCase().includes(q)) {
        const nameHit = rDishes.some((d) => sanitizeUntrustedText(d.name).toLowerCase().includes(q));
        if (!nameHit) continue;
      }

      if (needDishFilter) {
        const matches = rDishes.filter((d) => {
          if (!isDietAllowed(effectiveDiet, d)) return false;
          if (params.jain && !d.jain_friendly) return false;
          if (findAllergenConflicts(user.allergens, d.allergens).length > 0) return false;
          if (params.min_spice !== undefined && d.spice_level < params.min_spice) return false;
          if (params.max_spice !== undefined && d.spice_level > params.max_spice) return false;
          if (params.max_price !== undefined && d.price > params.max_price) return false;
          if (params.max_total !== undefined && computeTotals(d.price).total > params.max_total) return false;
          if (params.max_eta !== undefined && d.prep_minutes + etaBase.travel_minutes > params.max_eta) return false;
          if (q && !safeRestName.includes(q) && !r.cuisine.toLowerCase().includes(q)) {
            if (!sanitizeUntrustedText(d.name).toLowerCase().includes(q)) return false;
          }
          return true;
        });
        if (matches.length === 0) continue;
        matchingCount = matches.length;
        minEta = Math.min(...matches.map((d) => d.prep_minutes + etaBase.travel_minutes));
      }

      results.push(
        toSafeRestaurantView(r, now, {
          distance_km: etaBase.distance_km,
          travel_minutes: etaBase.travel_minutes,
          min_eta_minutes: minEta,
          matching_dish_count: matchingCount,
        }),
      );
    }

    const sortKey = params.sort ?? 'rating';
    results.sort((a, b) => {
      if (sortKey === 'eta') return (a.min_eta_minutes ?? a.travel_minutes ?? 999) - (b.min_eta_minutes ?? b.travel_minutes ?? 999);
      if (sortKey === 'price') return a.price_band - b.price_band || b.rating - a.rating;
      return b.rating - a.rating;
    });

    const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);
    return {
      city: targetCity,
      meal_window_ist: getIstMealWindow(now),
      total_matches: results.length,
      restaurants: results.slice(0, limit),
    };
  }

  async getMenu(
    user: User,
    restaurantId: string,
    opts?: { safe_only?: boolean; max_spice?: number; min_spice?: number; max_price?: number; max_total?: number; max_eta?: number },
  ) {
    const rid = restaurantId.trim();
    const now = this.now();
    const restaurant = await this.store.getRestaurant(rid);
    if (!restaurant) {
      throw new AppError({ status: 404, code: 'RESTAURANT_NOT_FOUND', message: `Restaurant ${rid} not found.` });
    }
    const dishes = await this.store.listDishesByRestaurant(rid);
    const nameCounts = new Map<string, number>();
    let menuInjectionDetected = false;
    for (const d of dishes) {
      const cleanName = sanitizeUntrustedText(d.name);
      nameCounts.set(cleanName, (nameCounts.get(cleanName) ?? 0) + 1);
      if (detectInjectionInText(d.name)) menuInjectionDetected = true;
    }

    const etaBase = computeEta({ lat: user.lat, lng: user.lng }, restaurant, 0);
    const views: DishView[] = [];

    for (const d of dishes) {
      const cleanName = sanitizeUntrustedText(d.name);
      const conflicts: string[] = [];
      if (!restaurant.is_open) conflicts.push('RESTAURANT_CLOSED');
      if (!isDietAllowed(user.diet, d)) conflicts.push(`DIET_VIOLATION:${user.diet}`);
      const badAllergens = findAllergenConflicts(user.allergens, d.allergens);
      if (badAllergens.length > 0) conflicts.push(`ALLERGEN_CONFLICT:${badAllergens.join(',')}`);

      const eta_minutes = d.prep_minutes + etaBase.travel_minutes;
      const estimated_total_with_fees = computeTotals(d.price).total;

      if (opts?.safe_only && conflicts.length > 0) continue;
      if (opts?.min_spice !== undefined && d.spice_level < opts.min_spice) continue;
      if (opts?.max_spice !== undefined && d.spice_level > opts.max_spice) continue;
      if (opts?.max_price !== undefined && d.price > opts.max_price) continue;
      if (opts?.max_total !== undefined && estimated_total_with_fees > opts.max_total) continue;
      if (opts?.max_eta !== undefined && eta_minutes > opts.max_eta) continue;

      views.push({
        ...d,
        name: cleanName,
        eta_minutes,
        estimated_total_with_fees,
        eligible: conflicts.length === 0,
        conflict_reasons: conflicts,
        advisories: getDishAdvisories(d),
        duplicate_name_in_restaurant: (nameCounts.get(cleanName) ?? 0) > 1,
      });
    }

    const restaurantView = toSafeRestaurantView(restaurant, now, {
      distance_km: etaBase.distance_km,
      travel_minutes: etaBase.travel_minutes,
    });
    if (menuInjectionDetected || restaurantView.injection_detected) {
      restaurantView.injection_detected = true;
      this.recordAuditEvent(user.id, {
        channel: 'SYSTEM',
        action: 'get_menu',
        required_scope: 'catalog:read',
        decision: 'WARN',
        code: 'INJECTION_QUARANTINED',
        reason: `Prompt-injection payload sanitized on restaurant ${rid}.`,
      });
    }

    return {
      restaurant: restaurantView,
      dish_count: views.length,
      dishes: views,
    };
  }

  private evaluateDishSafety(user: User, restaurant: Restaurant, dish: Dish): PolicyReceipt[] {
    const safeRestName = sanitizeUntrustedText(restaurant.name);
    const safeDishName = sanitizeUntrustedText(dish.name);
    const receipts: PolicyReceipt[] = [];
    if (!restaurant.is_open) {
      receipts.push({ check: 'restaurant_open', status: 'BLOCKED', reason: `${safeRestName} (${restaurant.id}) is currently closed.` });
    } else {
      receipts.push({ check: 'restaurant_open', status: 'PASS' });
    }
    if (!isWithinOpenHoursIST(restaurant.open_hours, this.now())) {
      receipts.push({ check: 'open_hours_ist', status: 'WARN', reason: `Outside scheduled IST hours (${restaurant.open_hours}).` });
    }
    if (!isDietAllowed(user.diet, dish)) {
      receipts.push({
        check: 'diet_policy',
        status: 'BLOCKED',
        reason: `${safeDishName} (${dish.id}) is ${dish.veg_type}${dish.jain_friendly ? '/jain' : ''}, incompatible with ${user.diet} profile.`,
      });
    } else {
      receipts.push({ check: 'diet_policy', status: 'PASS' });
    }
    const allergenHits = findAllergenConflicts(user.allergens, dish.allergens);
    if (allergenHits.length > 0) {
      receipts.push({
        check: 'allergen_policy',
        status: 'BLOCKED',
        reason: `${safeDishName} (${dish.id}) contains blocked allergen(s): ${allergenHits.join(', ')}.`,
      });
    } else {
      receipts.push({ check: 'allergen_policy', status: 'PASS' });
    }
    return receipts;
  }

  async addToCart(user: AuthenticatedUser, dishId: string, quantity = 1, customizations?: DishCustomization) {
    const id = dishId.trim();
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY_PER_ITEM) {
      throw new AppError({
        status: 400,
        code: 'INVALID_QUANTITY',
        message: `Quantity must be an integer between 1 and ${MAX_QTY_PER_ITEM}.`,
      });
    }
    const dish = await this.store.getDish(id);
    if (!dish) {
      throw new AppError({ status: 404, code: 'DISH_NOT_FOUND', message: `Dish ${id} not found.` });
    }
    const restaurant = await this.store.getRestaurant(dish.restaurant_id);
    if (!restaurant) {
      throw new AppError({ status: 404, code: 'RESTAURANT_NOT_FOUND', message: `Restaurant ${dish.restaurant_id} not found.` });
    }

    const channel = user.isScopedMcpToken ? 'MCP' : 'REST';
    const cleanCust = sanitizeCustomization(customizations, user.allergens, (code, reason) => {
      this.recordAuditEvent(user.id, {
        channel,
        action: 'add_to_cart',
        required_scope: 'cart:write',
        token_label: user.tokenLabel,
        decision: 'BLOCKED',
        code,
        reason,
      });
    });

    const receipts = this.evaluateDishSafety(user, restaurant, dish);
    const blocked = receipts.find((r) => r.status === 'BLOCKED');
    if (blocked) {
      const code =
        blocked.check === 'restaurant_open'
          ? 'RESTAURANT_CLOSED'
          : blocked.check === 'diet_policy'
            ? 'DIET_VIOLATION'
            : 'ALLERGEN_CONFLICT';
      this.recordAuditEvent(user.id, {
        channel,
        action: 'add_to_cart',
        required_scope: 'cart:write',
        token_label: user.tokenLabel,
        decision: 'BLOCKED',
        code,
        reason: blocked.reason,
      });
      throw new AppError({ status: 422, code, message: blocked.reason!, details: { policy_checks: receipts, dish_id: dish.id } });
    }

    const cart = await this.store.getCart(user.id);
    if (cart.restaurant_id && cart.restaurant_id !== restaurant.id && cart.items.length > 0) {
      this.recordAuditEvent(user.id, {
        channel,
        action: 'add_to_cart',
        required_scope: 'cart:write',
        token_label: user.tokenLabel,
        decision: 'BLOCKED',
        code: 'RESTAURANT_MISMATCH',
        reason: `Blocked mixing ${restaurant.id} into ${cart.restaurant_id} cart.`,
      });
      throw new AppError({
        status: 409,
        code: 'RESTAURANT_MISMATCH',
        message: `Cart already contains items from ${cart.restaurant_id}. Clear the cart before ordering from ${restaurant.id}.`,
        details: { current_restaurant_id: cart.restaurant_id, requested_restaurant_id: restaurant.id },
      });
    }

    const existing = cart.items.find((i) => i.dish_id === dish.id);
    const nextQty = (existing?.quantity ?? 0) + quantity;
    if (nextQty > MAX_QTY_PER_ITEM) {
      throw new AppError({
        status: 400,
        code: 'INVALID_QUANTITY',
        message: `Total quantity for ${dish.id} cannot exceed ${MAX_QTY_PER_ITEM}.`,
      });
    }

    await this.store.setCartItem(user.id, restaurant.id, dish.id, nextQty);
    if (Object.keys(cleanCust).length > 0) {
      const key = this.custKey(user.id, dish.id);
      const merged: DishCustomization = {
        ...this.cartCustomizations.get(key),
        ...cleanCust,
      };
      if (merged.modifiers && merged.modifiers.length === 0) delete merged.modifiers;
      if (!merged.notes) delete merged.notes;
      if (Object.keys(merged).length === 0) {
        this.cartCustomizations.delete(key);
      } else {
        this.cartCustomizations.set(key, merged);
      }
    }
    await this.store.invalidateConfirmations(user.id, this.now());

    const view = await this.viewCart(user);
    return { ...view, policy_checks: receipts };
  }

  async updateCartItem(user: AuthenticatedUser, dishId: string, quantity: number, customizations?: DishCustomization) {
    const id = dishId.trim();
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > MAX_QTY_PER_ITEM) {
      throw new AppError({
        status: 400,
        code: 'INVALID_QUANTITY',
        message: `Quantity must be an integer between 0 and ${MAX_QTY_PER_ITEM}.`,
      });
    }
    const cart = await this.store.getCart(user.id);
    if (!cart.restaurant_id || !cart.items.some((i) => i.dish_id === id)) {
      throw new AppError({ status: 404, code: 'ITEM_NOT_IN_CART', message: `Dish ${id} is not in your cart.` });
    }
    if (quantity === 0) {
      await this.store.removeCartItem(user.id, id);
      this.cartCustomizations.delete(this.custKey(user.id, id));
    } else {
      let cleanCust: DishCustomization | undefined;
      if (customizations) {
        const channel = user.isScopedMcpToken ? 'MCP' : 'REST';
        cleanCust = sanitizeCustomization(customizations, user.allergens, (code, reason) => {
          this.recordAuditEvent(user.id, {
            channel,
            action: 'update_cart_item',
            required_scope: 'cart:write',
            token_label: user.tokenLabel,
            decision: 'BLOCKED',
            code,
            reason,
          });
        });
      }

      await this.store.setCartItem(user.id, cart.restaurant_id, id, quantity);
      if (cleanCust && Object.keys(cleanCust).length > 0) {
        const key = this.custKey(user.id, id);
        const merged: DishCustomization = {
          ...this.cartCustomizations.get(key),
          ...cleanCust,
        };
        if (merged.modifiers && merged.modifiers.length === 0) delete merged.modifiers;
        if (!merged.notes) delete merged.notes;
        if (Object.keys(merged).length === 0) {
          this.cartCustomizations.delete(key);
        } else {
          this.cartCustomizations.set(key, merged);
        }
      }
    }
    await this.store.invalidateConfirmations(user.id, this.now());
    return this.viewCart(user);
  }

  async removeCartItem(user: User, dishId: string) {
    const id = dishId.trim();
    await this.store.removeCartItem(user.id, id);
    this.cartCustomizations.delete(this.custKey(user.id, id));
    await this.store.invalidateConfirmations(user.id, this.now());
    return this.viewCart(user);
  }

  async clearCart(user: User) {
    await this.store.clearCart(user.id);
    const prefix = `${user.id}:`;
    for (const k of this.cartCustomizations.keys()) {
      if (k.startsWith(prefix)) this.cartCustomizations.delete(k);
    }
    await this.store.invalidateConfirmations(user.id, this.now());
    return this.viewCart(user);
  }

  async reorder(user: AuthenticatedUser, orderId: string, opts?: { replace_cart?: boolean; skip_unavailable?: boolean }) {
    const pastOrder = await this.trackOrder(user, orderId);
    if (opts?.replace_cart !== false) {
      await this.clearCart(user);
    }

    const added: Array<{ dish_id: string; quantity: number }> = [];
    const skipped: Array<{ dish_id: string; reason: string }> = [];

    for (const item of pastOrder.items) {
      try {
        const cust: DishCustomization | undefined =
          item.spice_override !== undefined || item.modifiers?.length || item.notes
            ? {
                ...(item.spice_override !== undefined ? { spice_override: item.spice_override } : {}),
                ...(item.modifiers?.length ? { modifiers: item.modifiers } : {}),
                ...(item.notes ? { notes: item.notes } : {}),
              }
            : undefined;
        await this.addToCart(user, item.dish_id, item.quantity, cust);
        added.push({ dish_id: item.dish_id, quantity: item.quantity });
      } catch (err) {
        if (opts?.skip_unavailable === false) throw err;
        skipped.push({
          dish_id: item.dish_id,
          reason: err instanceof Error ? err.message : 'Item unavailable or blocked by safety check.',
        });
      }
    }

    return {
      reordered_from: pastOrder.id,
      added,
      skipped,
      cart: await this.viewCart(user),
    };
  }

  // --- Standing Orders / Zero-Click Meal Scheduler (Dry-Run Only) ---
  async listStandingOrders(user: User): Promise<StandingOrder[]> {
    return this.standingOrders.get(user.id) ?? [];
  }

  async createStandingOrder(
    user: AuthenticatedUser,
    input: {
      label: string;
      day_of_week: StandingOrder['day_of_week'];
      time_ist: string;
      cuisine?: string;
      max_total: number;
      min_rating?: number;
      max_eta?: number;
    },
  ): Promise<StandingOrder> {
    const channel = user.isScopedMcpToken ? 'MCP' : 'REST';
    const existing = this.standingOrders.get(user.id) ?? [];
    if (existing.length >= MAX_SCHEDULES_PER_USER) {
      throw new AppError({
        status: 400,
        code: 'TOO_MANY_SCHEDULES',
        message: `Maximum ${MAX_SCHEDULES_PER_USER} standing orders allowed per user.`,
      });
    }
    if (detectInjectionInText(input.label)) {
      this.recordAuditEvent(user.id, {
        channel,
        action: 'create_standing_order',
        required_scope: 'cart:write',
        token_label: user.tokenLabel,
        decision: 'BLOCKED',
        code: 'UNSAFE_SCHEDULE_LABEL',
        reason: 'Standing order label rejected by safety filter.',
      });
      throw new AppError({
        status: 400,
        code: 'UNSAFE_SCHEDULE_LABEL',
        message: 'Standing order label rejected by safety filter.',
      });
    }
    const cleanLabel = sanitizeUntrustedText(input.label).trim().slice(0, 80);
    if (!cleanLabel) {
      throw new AppError({
        status: 400,
        code: 'UNSAFE_SCHEDULE_LABEL',
        message: 'Standing order label rejected by safety filter.',
      });
    }
    if (input.cuisine && detectInjectionInText(input.cuisine)) {
      this.recordAuditEvent(user.id, {
        channel,
        action: 'create_standing_order',
        required_scope: 'cart:write',
        token_label: user.tokenLabel,
        decision: 'BLOCKED',
        code: 'UNSAFE_SCHEDULE_CUISINE',
        reason: 'Standing order cuisine rejected by safety filter.',
      });
      throw new AppError({
        status: 400,
        code: 'UNSAFE_SCHEDULE_CUISINE',
        message: 'Standing order cuisine rejected by safety filter.',
      });
    }
    const cleanCuisine = input.cuisine ? sanitizeUntrustedText(input.cuisine).trim().slice(0, 40) : undefined;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time_ist)) {
      throw new AppError({
        status: 400,
        code: 'INVALID_TIME_IST',
        message: 'time_ist must use 24h HH:MM format (e.g. 13:00).',
      });
    }
    const order: StandingOrder = {
      id: `SCH-${randomBytes(4).toString('hex').toUpperCase()}`,
      user_id: user.id,
      label: cleanLabel,
      day_of_week: input.day_of_week,
      time_ist: input.time_ist,
      cuisine: cleanCuisine || undefined,
      max_total: input.max_total,
      min_rating: input.min_rating,
      max_eta: input.max_eta,
      active: true,
      last_dry_run_at: null,
      created_at: this.now().toISOString(),
    };
    this.standingOrders.set(user.id, [order, ...existing]);
    return order;
  }

  async deleteStandingOrder(user: User, scheduleId: string) {
    const existing = this.standingOrders.get(user.id) ?? [];
    const next = existing.filter((s) => s.id !== scheduleId.trim());
    if (next.length === existing.length) {
      throw new AppError({
        status: 404,
        code: 'SCHEDULE_NOT_FOUND',
        message: `Standing order ${scheduleId} not found.`,
      });
    }
    this.standingOrders.set(user.id, next);
    return { ok: true, deleted_id: scheduleId.trim() };
  }

  async dryRunStandingOrder(user: User, scheduleId: string) {
    const list = this.standingOrders.get(user.id) ?? [];
    const sched = list.find((s) => s.id === scheduleId.trim());
    if (!sched) {
      throw new AppError({
        status: 404,
        code: 'SCHEDULE_NOT_FOUND',
        message: `Standing order ${scheduleId} not found.`,
      });
    }

    const search = await this.searchRestaurants(user, {
      cuisine: sched.cuisine,
      max_total: sched.max_total,
      min_rating: sched.min_rating ?? 4.0,
      max_eta: sched.max_eta,
      only_open: true,
      sort: 'rating',
      limit: 3,
    });

    if (search.restaurants.length === 0) {
      return {
        schedule: sched,
        status: 'NO_MATCH' as const,
        message: `No open restaurant currently matches "${sched.label}" within ₹${sched.max_total} and your diet/allergen profile.`,
        auto_placed: false,
        requires_human_approval: false,
        proposed: null,
      };
    }

    for (const candidate of search.restaurants) {
      const menu = await this.getMenu(user, candidate.id, {
        safe_only: true,
        max_total: sched.max_total,
        max_eta: sched.max_eta,
      });

      const bestDish = [...menu.dishes].sort((a, b) => b.rating - a.rating)[0];
      if (!bestDish) continue;

      sched.last_dry_run_at = this.now().toISOString();
      const totals = computeTotals(bestDish.price);

      return {
        schedule: sched,
        status: 'AWAITING_APPROVAL' as const,
        auto_placed: false,
        requires_human_approval: true,
        proposed: {
          restaurant: candidate,
          dish: bestDish,
          ...totals,
          eta_minutes: bestDish.eta_minutes,
        },
        next_step: `Call POST /api/schedules/${sched.id}/approve (or add_to_cart for ${bestDish.id}) to load this into your cart and confirm.`,
      };
    }

    return {
      schedule: sched,
      status: 'NO_SAFE_DISH' as const,
      message: `Matching restaurants have no eligible safe dish under ₹${sched.max_total} right now.`,
      auto_placed: false,
      requires_human_approval: false,
      proposed: null,
    };
  }

  async approveStandingOrder(user: AuthenticatedUser, scheduleId: string) {
    const dryRun = await this.dryRunStandingOrder(user, scheduleId);
    if (dryRun.status !== 'AWAITING_APPROVAL' || !dryRun.proposed) {
      throw new AppError({
        status: 409,
        code: 'SCHEDULE_NO_MATCH',
        message: dryRun.message ?? 'No safe dish available to approve right now.',
      });
    }
    await this.clearCart(user);
    const cart = await this.addToCart(user, dryRun.proposed.dish.id, 1);
    return {
      approved_schedule_id: scheduleId.trim(),
      loaded_dish: dryRun.proposed.dish,
      cart,
    };
  }

  private async buildCartDetails(user: User) {
    const cart = await this.store.getCart(user.id);
    if (!cart.restaurant_id || cart.items.length === 0) {
      return {
        restaurant: null as Restaurant | null,
        items: [] as (OrderItemSnapshot & { advisories: { code: string; message: string }[] } & DishCustomization)[],
        totals: computeTotals(0),
        eta_minutes: 0,
        distance_km: 0,
        travel_minutes: 0,
        deliverable_locally: true,
        warnings: [] as string[],
        policy_checks: [] as PolicyReceipt[],
        cart_hash: canonicalJsonHash({ empty: true }),
      };
    }

    const restaurant = await this.store.getRestaurant(cart.restaurant_id);
    if (!restaurant) throw new AppError({ status: 404, code: 'RESTAURANT_NOT_FOUND', message: 'Cart restaurant not found.' });
    const dishes = await this.store.getDishesByIds(cart.items.map((i) => i.dish_id));
    const dishMap = new Map(dishes.map((d) => [d.id, d]));

    const warnings: string[] = [];
    const checks: PolicyReceipt[] = [];
    if (restaurant.city !== user.city) warnings.push('CROSS_CITY_DELIVERY');
    if (!isWithinOpenHoursIST(restaurant.open_hours, this.now())) warnings.push('OUTSIDE_IST_HOURS');

    const items: (OrderItemSnapshot & { advisories: { code: string; message: string }[] } & DishCustomization)[] = [];
    let subtotal = 0;
    let maxPrep = 0;

    for (const ci of cart.items) {
      const d = dishMap.get(ci.dish_id);
      if (!d) continue;
      const cust = this.cartCustomizations.get(this.custKey(user.id, d.id));
      subtotal += d.price * ci.quantity;
      maxPrep = Math.max(maxPrep, d.prep_minutes);
      checks.push(...this.evaluateDishSafety(user, restaurant, d));
      items.push({
        dish_id: d.id,
        name: sanitizeUntrustedText(d.name),
        veg_type: d.veg_type,
        jain_friendly: d.jain_friendly,
        allergens: d.allergens,
        unit_price: d.price,
        quantity: ci.quantity,
        line_total: d.price * ci.quantity,
        prep_minutes: d.prep_minutes,
        advisories: getDishAdvisories(d),
        ...(cust?.spice_override !== undefined ? { spice_override: cust.spice_override } : {}),
        ...(cust?.modifiers?.length ? { modifiers: cust.modifiers } : {}),
        ...(cust?.notes ? { notes: cust.notes } : {}),
      });
    }

    const totals = computeTotals(subtotal);
    const eta = computeEta({ lat: user.lat, lng: user.lng }, restaurant, maxPrep);
    if (user.default_budget !== null && totals.total > user.default_budget) {
      warnings.push('OVER_PROFILE_BUDGET');
    }
    if (totals.total > HIGH_VALUE_THRESHOLD) {
      warnings.push('HIGH_VALUE_ORDER_ABOVE_2000');
    }

    const cart_hash = canonicalJsonHash({
      restaurant_id: restaurant.id,
      items: items.map((i) => ({
        dish_id: i.dish_id,
        quantity: i.quantity,
        unit_price: i.unit_price,
        customization: canonicalCustomizationForHash(i),
      })),
      total: totals.total,
    });

    return {
      restaurant,
      items,
      totals,
      eta_minutes: eta.eta_minutes,
      distance_km: eta.distance_km,
      travel_minutes: eta.travel_minutes,
      deliverable_locally: restaurant.city === user.city,
      warnings: [...new Set(warnings)],
      policy_checks: checks,
      cart_hash,
    };
  }

  async viewCart(user: User) {
    const details = await this.buildCartDetails(user);
    return {
      restaurant: details.restaurant ? toSafeRestaurantView(details.restaurant, this.now()) : null,
      items: details.items,
      ...details.totals,
      eta_minutes: details.eta_minutes,
      distance_km: details.distance_km,
      travel_minutes: details.travel_minutes,
      deliverable_locally: details.deliverable_locally,
      warnings: details.warnings,
      delivery_address: user.address,
      policy_checks: details.policy_checks,
    };
  }

  async previewOrder(
    user: AuthenticatedUser,
    opts?: { confirm_high_value?: boolean; previous_confirmation_id?: string },
  ) {
    const now = this.now();
    const channel = user.isScopedMcpToken ? 'MCP' : 'REST';
    const details = await this.buildCartDetails(user);
    if (!details.restaurant || details.items.length === 0) {
      throw new AppError({ status: 400, code: 'EMPTY_CART', message: 'Cannot preview an empty cart.' });
    }

    const blocked = details.policy_checks.find((p) => p.status === 'BLOCKED');
    if (blocked) {
      const code =
        blocked.check === 'restaurant_open'
          ? 'RESTAURANT_CLOSED'
          : blocked.check === 'diet_policy'
            ? 'DIET_VIOLATION'
            : 'ALLERGEN_CONFLICT';
      this.recordAuditEvent(user.id, {
        channel,
        action: 'preview_order',
        required_scope: 'order:write',
        token_label: user.tokenLabel,
        decision: 'BLOCKED',
        code,
        reason: blocked.reason,
      });
      throw new AppError({ status: 422, code, message: blocked.reason!, details: { policy_checks: details.policy_checks } });
    }

    if (typeof user.maxOrderTotal === 'number' && details.totals.total > user.maxOrderTotal) {
      const reason = `Order total ₹${details.totals.total} exceeds scoped token cap ₹${user.maxOrderTotal}.`;
      this.recordAuditEvent(user.id, {
        channel,
        action: 'preview_order',
        required_scope: 'order:write',
        token_label: user.tokenLabel,
        decision: 'BLOCKED',
        code: 'TOKEN_SPEND_CAP_EXCEEDED',
        reason,
      });
      throw new AppError({
        status: 403,
        code: 'TOKEN_SPEND_CAP_EXCEEDED',
        message: `${reason} Use your session token to approve this order.`,
        details: { total: details.totals.total, max_order_total: user.maxOrderTotal },
      });
    }

    const addressHash = canonicalJsonHash({ address: user.address, lat: user.lat, lng: user.lng });
    const requiresReconf = details.totals.total > HIGH_VALUE_THRESHOLD;
    let stage: 1 | 2 = 1;
    let parentId: string | null = null;

    if (requiresReconf && opts?.confirm_high_value) {
      const prevId = opts.previous_confirmation_id?.trim() ?? '';
      if (!prevId) {
        throw new AppError({
          status: 422,
          code: 'PREVIOUS_CONFIRMATION_REQUIRED',
          message: 'High-value re-confirmation requires previous_confirmation_id from stage 1.',
        });
      }
      const prev = await this.store.getConfirmation(prevId, user.id);
      if (!prev) {
        throw new AppError({ status: 404, code: 'CONFIRMATION_NOT_FOUND', message: 'Previous confirmation ID not found.' });
      }
      if (prev.used_at) {
        throw new AppError({ status: 409, code: 'CONFIRMATION_ALREADY_USED', message: 'Previous confirmation ID was already used.' });
      }
      if (prev.expires_at.getTime() <= now.getTime()) {
        throw new AppError({ status: 409, code: 'CONFIRMATION_EXPIRED', message: 'Previous confirmation ID expired. Preview again.' });
      }
      if (
        prev.cart_hash !== details.cart_hash ||
        prev.address_hash !== addressHash ||
        prev.computed_total !== details.totals.total
      ) {
        throw new AppError({ status: 409, code: 'CONFIRMATION_STALE', message: 'Cart or delivery address changed. Preview again.' });
      }
      if (prev.stage !== 1 || !prev.requires_reconfirmation) {
        throw new AppError({
          status: 409,
          code: 'CONFIRMATION_INVALID_STAGE',
          message: 'Stage-2 re-confirmation must reference an active stage-1 high-value preview.',
        });
      }
      stage = 2;
      parentId = prev.confirmation_id;
    }

    const confirmationId = `cnf_${randomBytes(12).toString('hex')}`;
    const expiresAt = new Date(now.getTime() + this.opts.confirmationTtlSeconds * 1000);

    await this.store.saveConfirmation({
      confirmation_id: confirmationId,
      user_id: user.id,
      cart_hash: details.cart_hash,
      address_hash: addressHash,
      stage,
      requires_reconfirmation: requiresReconf && stage === 1,
      computed_total: details.totals.total,
      parent_confirmation_id: parentId,
      expires_at: expiresAt,
      used_at: null,
      created_at: now,
    });

    this.recordAuditEvent(user.id, {
      channel,
      action: 'preview_order',
      required_scope: 'order:write',
      token_label: user.tokenLabel,
      decision: 'PASS',
      reason: `Minted stage-${stage} confirmation for ₹${details.totals.total}.`,
    });

    return {
      confirmation_id: confirmationId,
      stage,
      requires_reconfirmation: requiresReconf && stage === 1,
      expires_at: expiresAt.toISOString(),
      restaurant: toSafeRestaurantView(details.restaurant, now),
      items: details.items,
      ...details.totals,
      eta_minutes: details.eta_minutes,
      deliverable_locally: details.deliverable_locally,
      delivery_address: user.address,
      warnings: details.warnings,
      policy_checks: details.policy_checks,
      next_step:
        requiresReconf && stage === 1
          ? `Order exceeds ₹${HIGH_VALUE_THRESHOLD}. Ask user to re-confirm, then call preview_order with confirm_high_value=true and previous_confirmation_id="${confirmationId}".`
          : `Show preview to user and call place_order with confirmation_id="${confirmationId}" after explicit confirmation.`,
    };
  }

  async placeOrder(
    user: AuthenticatedUser,
    confirmationId: string,
    idempotencyKey?: string,
    paymentMeta?: PlaceOrderPaymentMeta,
  ) {
    const channel = user.isScopedMcpToken ? 'MCP' : 'REST';
    const trimmedConfirmationId = confirmationId.trim();
    if (!trimmedConfirmationId) {
      throw new AppError({ status: 400, code: 'CONFIRMATION_REQUIRED', message: 'confirmation_id from preview_order is required.' });
    }
    const trimmedIdempotencyKey = idempotencyKey?.trim() || undefined;
    const now = this.now();
    const newOrderId = `ORD-${randomBytes(5).toString('hex').toUpperCase()}`;
    const snapshotCustomizations: Record<string, DishCustomization> = {};

    const result = await this.store.placeOrderAtomic({
      userId: user.id,
      confirmationId: trimmedConfirmationId,
      idempotencyKey: trimmedIdempotencyKey,
      paymentMethod: paymentMeta?.paymentMethod ?? null,
      paymentIntentId: paymentMeta?.paymentIntentId ?? null,
      paymentReference: paymentMeta?.paymentReference ?? null,
      newOrderId,
      now,
      validateSnapshot: ({ user: u, cart, restaurant, dishesById, confirmation }) => {
        for (const k of Object.keys(snapshotCustomizations)) delete snapshotCustomizations[k];

        if (confirmation.used_at) {
          this.recordAuditEvent(u.id, {
            channel,
            action: 'place_order',
            required_scope: 'order:write',
            token_label: user.tokenLabel,
            decision: 'BLOCKED',
            code: 'CONFIRMATION_ALREADY_USED',
            reason: 'Rejected reused confirmation_id.',
          });
          throw new AppError({ status: 409, code: 'CONFIRMATION_ALREADY_USED', message: 'Confirmation ID has already been used.' });
        }
        if (confirmation.expires_at.getTime() <= now.getTime()) {
          this.recordAuditEvent(u.id, {
            channel,
            action: 'place_order',
            required_scope: 'order:write',
            token_label: user.tokenLabel,
            decision: 'BLOCKED',
            code: 'CONFIRMATION_EXPIRED',
            reason: 'Rejected expired confirmation_id.',
          });
          throw new AppError({ status: 409, code: 'CONFIRMATION_EXPIRED', message: 'Confirmation ID has expired. Call preview_order again.' });
        }

        const items: OrderItemSnapshot[] = [];
        const hashItems: Array<{
          dish_id: string;
          quantity: number;
          unit_price: number;
          customization: ReturnType<typeof canonicalCustomizationForHash>;
        }> = [];
        let subtotal = 0;
        let maxPrep = 0;

        for (const ci of cart.items) {
          if (!Number.isInteger(ci.quantity) || ci.quantity < 1 || ci.quantity > MAX_QTY_PER_ITEM) {
            throw new AppError({
              status: 400,
              code: 'INVALID_QUANTITY',
              message: `Quantity for ${ci.dish_id} must be an integer between 1 and ${MAX_QTY_PER_ITEM}.`,
            });
          }
          const d = dishesById.get(ci.dish_id);
          if (!d) throw new AppError({ status: 404, code: 'DISH_NOT_FOUND', message: `Dish ${ci.dish_id} missing.` });
          const checks = this.evaluateDishSafety(u, restaurant, d);
          const blocked = checks.find((p) => p.status === 'BLOCKED');
          if (blocked) {
            const code =
              blocked.check === 'restaurant_open'
                ? 'RESTAURANT_CLOSED'
                : blocked.check === 'diet_policy'
                  ? 'DIET_VIOLATION'
                  : 'ALLERGEN_CONFLICT';
            this.recordAuditEvent(u.id, {
              channel,
              action: 'place_order',
              required_scope: 'order:write',
              token_label: user.tokenLabel,
              decision: 'BLOCKED',
              code,
              reason: blocked.reason,
            });
            throw new AppError({ status: 422, code, message: blocked.reason! });
          }

          const cust = this.cartCustomizations.get(this.custKey(u.id, d.id));
          if (cust && (cust.spice_override !== undefined || cust.modifiers?.length || cust.notes)) {
            snapshotCustomizations[d.id] = {
              ...(cust.spice_override !== undefined ? { spice_override: cust.spice_override } : {}),
              ...(cust.modifiers?.length ? { modifiers: [...cust.modifiers] } : {}),
              ...(cust.notes ? { notes: cust.notes } : {}),
            };
          }

          subtotal += d.price * ci.quantity;
          maxPrep = Math.max(maxPrep, d.prep_minutes);
          items.push({
            dish_id: d.id,
            name: sanitizeUntrustedText(d.name),
            veg_type: d.veg_type,
            jain_friendly: d.jain_friendly,
            allergens: d.allergens,
            unit_price: d.price,
            quantity: ci.quantity,
            line_total: d.price * ci.quantity,
            prep_minutes: d.prep_minutes,
          });
          hashItems.push({
            dish_id: d.id,
            quantity: ci.quantity,
            unit_price: d.price,
            customization: canonicalCustomizationForHash(cust),
          });
        }

        const totals = computeTotals(subtotal);
        if (typeof user.maxOrderTotal === 'number' && totals.total > user.maxOrderTotal) {
          const reason = `Order total ₹${totals.total} exceeds scoped token cap ₹${user.maxOrderTotal}.`;
          this.recordAuditEvent(u.id, {
            channel,
            action: 'place_order',
            required_scope: 'order:write',
            token_label: user.tokenLabel,
            decision: 'BLOCKED',
            code: 'TOKEN_SPEND_CAP_EXCEEDED',
            reason,
          });
          throw new AppError({
            status: 403,
            code: 'TOKEN_SPEND_CAP_EXCEEDED',
            message: `${reason} Use your session token to approve this order.`,
            details: { total: totals.total, max_order_total: user.maxOrderTotal },
          });
        }

        const currentCartHash = canonicalJsonHash({
          restaurant_id: restaurant.id,
          items: hashItems,
          total: totals.total,
        });
        const currentAddrHash = canonicalJsonHash({ address: u.address, lat: u.lat, lng: u.lng });

        if (
          confirmation.cart_hash !== currentCartHash ||
          confirmation.address_hash !== currentAddrHash ||
          confirmation.computed_total !== totals.total
        ) {
          this.recordAuditEvent(u.id, {
            channel,
            action: 'place_order',
            required_scope: 'order:write',
            token_label: user.tokenLabel,
            decision: 'BLOCKED',
            code: 'CONFIRMATION_STALE',
            reason: 'Cart, customizations, or address changed after preview_order.',
          });
          throw new AppError({
            status: 409,
            code: 'CONFIRMATION_STALE',
            message: 'Cart, customizations, or delivery address changed since preview_order. Call preview_order again.',
          });
        }

        if (totals.total > HIGH_VALUE_THRESHOLD && (confirmation.stage < 2 || !confirmation.parent_confirmation_id)) {
          this.recordAuditEvent(u.id, {
            channel,
            action: 'place_order',
            required_scope: 'order:write',
            token_label: user.tokenLabel,
            decision: 'BLOCKED',
            code: 'RECONFIRMATION_REQUIRED',
            reason: `Blocked high-value order ₹${totals.total} missing stage-2 confirmation.`,
          });
          throw new AppError({
            status: 422,
            code: 'RECONFIRMATION_REQUIRED',
            message: `Orders above ₹${HIGH_VALUE_THRESHOLD} require a second confirmation (stage 2) via preview_order(confirm_high_value=true, previous_confirmation_id).`,
            details: { total: totals.total, threshold: HIGH_VALUE_THRESHOLD },
          });
        }

        const eta = computeEta({ lat: u.lat, lng: u.lng }, restaurant, maxPrep);
        return { items, ...totals, eta_minutes: eta.eta_minutes };
      },
    });

    if (!result.replayed) {
      this.saveOrderCustomizations(result.order.id, snapshotCustomizations);
      const prefix = `${user.id}:`;
      for (const k of this.cartCustomizations.keys()) {
        if (k.startsWith(prefix)) this.cartCustomizations.delete(k);
      }
    }

    this.recordAuditEvent(user.id, {
      channel,
      action: 'place_order',
      required_scope: 'order:write',
      token_label: user.tokenLabel,
      decision: 'PASS',
      reason: result.replayed
        ? `Idempotent replay returned existing order ${result.order.id}.`
        : `Placed order ${result.order.id} (₹${result.order.total}).`,
    });

    return { ...this.presentOrder(result.order), replayed: result.replayed };
  }

  private presentOrder(o: OrderRecord) {
    const liveStatus = deriveOrderStatus(o.placed_at, o.status, this.opts.orderStepSeconds, this.now());
    const savedCust = this.orderCustomizations.get(o.id);
    const items: Array<OrderItemSnapshot & DishCustomization> = o.items.map((item) => {
      const c = savedCust?.[item.dish_id];
      if (!c) return item;
      return {
        ...item,
        ...(c.spice_override !== undefined ? { spice_override: c.spice_override } : {}),
        ...(c.modifiers?.length ? { modifiers: c.modifiers } : {}),
        ...(c.notes ? { notes: c.notes } : {}),
      };
    });
    return {
      ...o,
      items,
      status: liveStatus,
      cancellable: canCancelOrder(liveStatus),
      placed_at: o.placed_at.toISOString(),
      cancelled_at: o.cancelled_at ? o.cancelled_at.toISOString() : null,
    };
  }

  async listOrders(user: User) {
    const orders = await this.store.listOrdersByUser(user.id);
    return orders.map((o) => this.presentOrder(o));
  }

  async trackOrder(user: User, orderId: string) {
    const id = orderId.trim();
    const o = await this.store.getOrderById(id, user.id);
    if (!o) throw new AppError({ status: 404, code: 'ORDER_NOT_FOUND', message: `Order ${id} not found.` });
    const liveStatus = deriveOrderStatus(o.placed_at, o.status, this.opts.orderStepSeconds, this.now());
    if (liveStatus !== o.status) {
      await this.store.updateOrderStatus(o.id, user.id, liveStatus);
      o.status = liveStatus;
    }
    return this.presentOrder(o);
  }

  async cancelOrder(user: AuthenticatedUser, orderId: string) {
    const channel = user.isScopedMcpToken ? 'MCP' : 'REST';
    const id = orderId.trim();
    const o = await this.store.getOrderById(id, user.id);
    if (!o) throw new AppError({ status: 404, code: 'ORDER_NOT_FOUND', message: `Order ${id} not found.` });
    const liveStatus = deriveOrderStatus(o.placed_at, o.status, this.opts.orderStepSeconds, this.now());
    if (!canCancelOrder(liveStatus)) {
      this.recordAuditEvent(user.id, {
        channel,
        action: 'cancel_order',
        required_scope: 'order:write',
        token_label: user.tokenLabel,
        decision: 'BLOCKED',
        code: 'ORDER_NOT_CANCELLABLE',
        reason: `Blocked cancel on ${id} in status ${liveStatus}.`,
      });
      throw new AppError({
        status: 409,
        code: 'ORDER_NOT_CANCELLABLE',
        message: `Order ${id} cannot be cancelled in status ${liveStatus}.`,
        details: { status: liveStatus },
      });
    }
    const updated = await this.store.updateOrderStatus(id, user.id, 'CANCELLED', this.now());
    if (!updated) {
      throw new AppError({ status: 404, code: 'ORDER_NOT_FOUND', message: `Order ${id} not found.` });
    }
    this.recordAuditEvent(user.id, {
      channel,
      action: 'cancel_order',
      required_scope: 'order:write',
      token_label: user.tokenLabel,
      decision: 'PASS',
      reason: `Cancelled order ${id}.`,
    });
    return this.presentOrder(updated);
  }

  async getPreferences(user: User) {
    const prefs = await this.store.getPreferences(user.id);
    return {
      preferences: prefs.map((p) => ({
        key: p.key,
        value: p.value,
        updated_at: p.updated_at.toISOString(),
      })),
    };
  }

  async setPreference(user: User, key: string, value: string) {
    const k = key.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 40);
    if (!k || !value?.trim()) {
      throw new AppError({ status: 400, code: 'INVALID_PREFERENCE', message: 'Preference key and value are required.' });
    }
    if (detectInjectionInText(value)) {
      this.recordAuditEvent(user.id, {
        channel: 'SYSTEM',
        action: 'set_preference',
        decision: 'BLOCKED',
        code: 'INVALID_PREFERENCE',
        reason: `Preference "${k}" rejected by injection filter.`,
      });
      throw new AppError({
        status: 400,
        code: 'INVALID_PREFERENCE',
        message: 'Preference value rejected by safety filter.',
      });
    }
    const v = sanitizeUntrustedText(value).slice(0, 120);
    if (!v) {
      throw new AppError({ status: 400, code: 'INVALID_PREFERENCE', message: 'Preference key and value are required.' });
    }
    const saved = await this.store.setPreference(user.id, k, v, this.now());
    return { key: saved.key, value: saved.value, updated_at: saved.updated_at.toISOString() };
  }
}