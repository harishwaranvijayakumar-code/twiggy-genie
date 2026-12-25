import { randomBytes } from 'node:crypto';
import {
  CITY_CENTROIDS,
  computeEta,
  detectInjectionInText,
  normalizeCity,
  sanitizeUntrustedText,
} from './domain.js';
import type { AuthenticatedUser, CommerceService } from './service.js';
import { AppError, type City, type User } from './types.js';

export type AddressTag = 'HOME' | 'OFFICE' | 'PG_HOSTEL' | 'FRIENDS_PLACE' | 'OTHER';

export type DropOffPreset =
  | 'HAND_TO_ME'
  | 'LEAVE_AT_DOOR'
  | 'LEAVE_WITH_SECURITY'
  | 'GATE_DROP_OFF'
  | 'CALL_ON_ARRIVAL';

export type TipConfig =
  | { mode: 'none' }
  | { mode: 'flat'; amount: number }
  | { mode: 'percent'; percent: number };

export type MembershipPlanId = 'FREE' | 'ONE_LITE' | 'ONE' | 'ONE_BLCK';

export type EcoDeliveryPreferences = {
  cutlery_opt_out: boolean;
  drop_off_preset: DropOffPreset;
  drop_off_note: string | null;
  tip: TipConfig;
  updated_at: string;
};

export type SavedAddress = {
  id: string;
  user_id: string;
  tag: AddressTag;
  label: string;
  address: string;
  landmark: string | null;
  city: City;
  lat: number;
  lng: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type MembershipPlanSpec = {
  id: MembershipPlanId;
  name: string;
  price_inr: number;
  duration_months: number;
  free_delivery_min_order: number | null;
  max_free_delivery_km: number;
  waives_surge: boolean;
  cashback_percent: number;
  max_cashback_per_order: number;
  perks: string[];
};

export type UserMembership = {
  plan_id: MembershipPlanId;
  subscribed_at: string | null;
  expires_at: string | null;
  auto_renew: boolean;
  coin_balance: number;
};

export type SavingsLedgerEntry = {
  id: string;
  order_id: string;
  month_key: string; // YYYY-MM in IST
  plan_id: MembershipPlanId;
  subtotal: number;
  delivery_fee_saved: number;
  surge_fee_saved: number;
  cashback_coins_earned: number;
  total_saved: number;
  created_at: string;
};

export type CheckoutQuote = {
  plan_id: MembershipPlanId;
  plan_name: string;
  address_id: string | null;
  address_label: string | null;
  subtotal: number;
  gst: number;
  base_delivery_fee: number;
  effective_delivery_fee: number;
  delivery_fee_saved: number;
  free_delivery_unlocked: boolean;
  amount_for_free_delivery: number | null;
  free_delivery_distance_exceeded: boolean;
  base_surge_fee: number;
  effective_surge_fee: number;
  surge_fee_saved: number;
  simulated_platform_fee: number;
  tip_amount: number;
  tip_config: TipConfig;
  cashback_coins_earned: number;
  total_saved: number;
  base_total: number;
  adjusted_total: number;
  savings_applied: boolean;
  delivery_preferences: EcoDeliveryPreferences;
  note: string;
};

export const MEMBERSHIP_PLANS: Record<MembershipPlanId, MembershipPlanSpec> = {
  FREE: {
    id: 'FREE',
    name: 'Standard (Free)',
    price_inr: 0,
    duration_months: 1,
    free_delivery_min_order: null,
    max_free_delivery_km: 0,
    waives_surge: false,
    cashback_percent: 0,
    max_cashback_per_order: 0,
    perks: ['Standard delivery fees', 'No monthly subscription charge'],
  },
  ONE_LITE: {
    id: 'ONE_LITE',
    name: 'Twiggy One Lite',
    price_inr: 99,
    duration_months: 3,
    free_delivery_min_order: 149,
    max_free_delivery_km: 7,
    waives_surge: false,
    cashback_percent: 2,
    max_cashback_per_order: 30,
    perks: [
      'Free delivery on orders of ₹149+ within 7 km',
      '2% bonus cashback coins (up to ₹30/order)',
    ],
  },
  ONE: {
    id: 'ONE',
    name: 'Twiggy One',
    price_inr: 149,
    duration_months: 3,
    free_delivery_min_order: 99,
    max_free_delivery_km: 7,
    waives_surge: true,
    cashback_percent: 5,
    max_cashback_per_order: 60,
    perks: [
      'Free delivery on orders of ₹99+ within 7 km',
      'Surge fees waived during peak rain or rush hours',
      '5% bonus cashback coins (up to ₹60/order)',
    ],
  },
  ONE_BLCK: {
    id: 'ONE_BLCK',
    name: 'Twiggy One BLCK',
    price_inr: 299,
    duration_months: 3,
    free_delivery_min_order: 99,
    max_free_delivery_km: 10,
    waives_surge: true,
    cashback_percent: 8,
    max_cashback_per_order: 100,
    perks: [
      'Free delivery on orders of ₹99+ within 10 km',
      'Surge fees waived during peak rain or rush hours',
      '8% bonus cashback coins (up to ₹100/order)',
      'Simulated priority dispatch tag on KOT tickets',
    ],
  },
};

export const TIP_PRESETS_FLAT = [10, 20, 50] as const;
export const SIMULATED_PLATFORM_FEE_INR = 17.58; // March 2026 Indian app reference incl. GST
const MAX_ADDRESSES_PER_USER = 10;
const MAX_LEDGER_ENTRIES_PER_USER = 500;
const MAX_FLAT_TIP = 500;
const MAX_PERCENT_TIP = 25;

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

function cleanSafeText(
  raw: string,
  fieldLabel: string,
  maxLen: number,
  userId: string,
  service: CommerceService,
): string {
  if (detectInjectionInText(raw)) {
    service.recordAuditEvent(userId, {
      channel: 'SYSTEM',
      action: `batch1:sanitize_${fieldLabel}`,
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
  return sanitizeUntrustedText(raw).trim().slice(0, maxLen);
}

function normalizeTip(raw?: TipConfig): TipConfig {
  if (!raw || raw.mode === 'none') return { mode: 'none' };
  if (raw.mode === 'flat') {
    const amount = Math.round(raw.amount);
    if (!Number.isFinite(amount) || amount < 1 || amount > MAX_FLAT_TIP) {
      throw new AppError({
        status: 400,
        code: 'INVALID_TIP',
        message: `Flat tip must be between ₹1 and ₹${MAX_FLAT_TIP}.`,
      });
    }
    return { mode: 'flat', amount };
  }
  const percent = Math.round(raw.percent);
  if (!Number.isFinite(percent) || percent < 1 || percent > MAX_PERCENT_TIP) {
    throw new AppError({
      status: 400,
      code: 'INVALID_TIP',
      message: `Percentage tip must be between 1% and ${MAX_PERCENT_TIP}%.`,
    });
  }
  return { mode: 'percent', percent };
}

function computeTipAmount(tip: TipConfig, subtotal: number): number {
  if (subtotal <= 0 || tip.mode === 'none') return 0;
  if (tip.mode === 'flat') return tip.amount;
  return Math.round((subtotal * tip.percent) / 100);
}

function defaultEcoPrefs(nowIso: string): EcoDeliveryPreferences {
  return {
    cutlery_opt_out: true,
    drop_off_preset: 'HAND_TO_ME',
    drop_off_note: null,
    tip: { mode: 'none' },
    updated_at: nowIso,
  };
}

export class Batch1Features {
  private readonly addressesByUser = new Map<string, SavedAddress[]>();
  private readonly prefsByAddress = new Map<string, EcoDeliveryPreferences>();
  private readonly membershipByUser = new Map<string, UserMembership>();
  private readonly savingsByUser = new Map<string, SavingsLedgerEntry[]>();
  private readonly creditedOrderIds = new Map<string, Set<string>>();

  constructor(
    private readonly service: CommerceService,
    private readonly now: () => Date,
  ) {}

  private prefKey(userId: string, addressId: string): string {
    return `${userId}:${addressId}`;
  }

  private ensureAddresses(user: User): SavedAddress[] {
    let list = this.addressesByUser.get(user.id);
    if (!list) {
      const nowIso = this.now().toISOString();
      const home: SavedAddress = {
        id: `ADR-${randomBytes(4).toString('hex').toUpperCase()}`,
        user_id: user.id,
        tag: 'HOME',
        label: 'Home',
        address: user.address,
        landmark: null,
        city: user.city,
        lat: user.lat,
        lng: user.lng,
        is_active: true,
        created_at: nowIso,
        updated_at: nowIso,
      };
      list = [home];
      this.addressesByUser.set(user.id, list);
      this.prefsByAddress.set(this.prefKey(user.id, home.id), defaultEcoPrefs(nowIso));
    }
    return list;
  }

  private resolveAddress(user: User, addressId: string): SavedAddress {
    const list = this.ensureAddresses(user);
    const trimmed = addressId.trim();
    if (trimmed === 'active') {
      const active = list.find((a) => a.is_active) ?? list[0];
      if (!active) {
        throw new AppError({
          status: 404,
          code: 'ADDRESS_NOT_FOUND',
          message: 'No saved delivery address found.',
        });
      }
      return active;
    }
    const found = list.find((a) => a.id === trimmed);
    if (!found) {
      throw new AppError({
        status: 404,
        code: 'ADDRESS_NOT_FOUND',
        message: `Saved address ${trimmed} not found.`,
      });
    }
    return found;
  }

  private ensureMembership(userId: string): UserMembership {
    let mem = this.membershipByUser.get(userId);
    if (!mem) {
      mem = {
        plan_id: 'FREE',
        subscribed_at: null,
        expires_at: null,
        auto_renew: false,
        coin_balance: 0,
      };
      this.membershipByUser.set(userId, mem);
      return mem;
    }
    if (
      mem.plan_id !== 'FREE' &&
      mem.expires_at &&
      new Date(mem.expires_at).getTime() <= this.now().getTime()
    ) {
      mem = {
        ...mem,
        plan_id: 'FREE',
        expires_at: null,
        auto_renew: false,
      };
      this.membershipByUser.set(userId, mem);
    }
    return mem;
  }

  // --- 1. Saved Multi-Address Book ---

  async listAddresses(user: User, restaurantId?: string) {
    const list = this.ensureAddresses(user);
    const active = list.find((a) => a.is_active) ?? list[0];
    if (!active) {
      return {
        active_address_id: null,
        total: 0,
        addresses: [],
      };
    }

    let restCoords: { id: string; name: string; lat: number; lng: number } | null = null;
    if (restaurantId?.trim()) {
      const r = await this.service.store.getRestaurant(restaurantId.trim());
      if (r) {
        restCoords = { id: r.id, name: sanitizeUntrustedText(r.name), lat: r.lat, lng: r.lng };
      }
    } else {
      const cart = await this.service.viewCart(user);
      if (cart.restaurant) {
        restCoords = {
          id: cart.restaurant.id,
          name: cart.restaurant.name,
          lat: cart.restaurant.lat,
          lng: cart.restaurant.lng,
        };
      }
    }

    const activeTravel = restCoords
      ? computeEta({ lat: active.lat, lng: active.lng }, restCoords, 0).travel_minutes
      : null;

    const addresses = list.map((addr) => {
      const prefs =
        this.prefsByAddress.get(this.prefKey(user.id, addr.id)) ??
        defaultEcoPrefs(addr.updated_at);
      const eta = restCoords
        ? computeEta({ lat: addr.lat, lng: addr.lng }, restCoords, 0)
        : null;
      return {
        ...addr,
        preferences: prefs,
        eta_preview:
          eta && restCoords
            ? {
                restaurant_id: restCoords.id,
                restaurant_name: restCoords.name,
                distance_km: eta.distance_km,
                travel_minutes: eta.travel_minutes,
                delta_minutes_vs_active: activeTravel !== null ? eta.travel_minutes - activeTravel : 0,
              }
            : null,
      };
    });

    return {
      active_address_id: active.id,
      total: addresses.length,
      addresses,
    };
  }

  async createAddress(
    user: AuthenticatedUser,
    input: {
      tag: AddressTag;
      label: string;
      address: string;
      landmark?: string;
      city: string;
      lat?: number;
      lng?: number;
      set_active?: boolean;
      preferences?: Partial<Omit<EcoDeliveryPreferences, 'updated_at'>>;
    },
  ) {
    const list = this.ensureAddresses(user);
    if (list.length >= MAX_ADDRESSES_PER_USER) {
      throw new AppError({
        status: 400,
        code: 'TOO_MANY_ADDRESSES',
        message: `Maximum ${MAX_ADDRESSES_PER_USER} saved addresses allowed.`,
      });
    }

    const city = normalizeCity(input.city);
    if (!city) {
      throw new AppError({
        status: 400,
        code: 'INVALID_CITY',
        message: `Unsupported city "${input.city}". Supported: Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune.`,
      });
    }

    const label = cleanSafeText(input.label, 'address_label', 40, user.id, this.service);
    const address = cleanSafeText(input.address, 'address_text', 240, user.id, this.service);
    const landmark = input.landmark
      ? cleanSafeText(input.landmark, 'address_landmark', 120, user.id, this.service)
      : null;

    if (!label || address.length < 3) {
      throw new AppError({
        status: 400,
        code: 'INVALID_ADDRESS',
        message: 'A valid address label and street address (min 3 chars) are required.',
      });
    }

    const lat = input.lat ?? CITY_CENTROIDS[city].lat;
    const lng = input.lng ?? CITY_CENTROIDS[city].lng;
    const nowIso = this.now().toISOString();
    const saved: SavedAddress = {
      id: `ADR-${randomBytes(4).toString('hex').toUpperCase()}`,
      user_id: user.id,
      tag: input.tag,
      label,
      address,
      landmark: landmark || null,
      city,
      lat,
      lng,
      is_active: false,
      created_at: nowIso,
      updated_at: nowIso,
    };

    list.push(saved);
    const initialPrefs = defaultEcoPrefs(nowIso);
    this.prefsByAddress.set(this.prefKey(user.id, saved.id), initialPrefs);

    if (input.preferences) {
      this.updateDeliveryPreferences(user, saved.id, input.preferences);
    }

    if (input.set_active) {
      return this.activateAddress(user, saved.id);
    }

    return {
      address: saved,
      preferences: this.prefsByAddress.get(this.prefKey(user.id, saved.id)) ?? initialPrefs,
    };
  }

  async updateAddress(
    user: User,
    addressId: string,
    patch: {
      tag?: AddressTag;
      label?: string;
      address?: string;
      landmark?: string | null;
      city?: string;
      lat?: number;
      lng?: number;
    },
  ) {
    const addr = this.resolveAddress(user, addressId);
    if (patch.tag !== undefined) addr.tag = patch.tag;
    if (patch.label !== undefined) {
      const clean = cleanSafeText(patch.label, 'address_label', 40, user.id, this.service);
      if (!clean) {
        throw new AppError({
          status: 400,
          code: 'INVALID_ADDRESS',
          message: 'Label cannot be empty.',
        });
      }
      addr.label = clean;
    }
    if (patch.address !== undefined) {
      const clean = cleanSafeText(patch.address, 'address_text', 240, user.id, this.service);
      if (clean.length < 3) {
        throw new AppError({
          status: 400,
          code: 'INVALID_ADDRESS',
          message: 'Address too short.',
        });
      }
      addr.address = clean;
    }
    if (patch.landmark !== undefined) {
      addr.landmark =
        patch.landmark === null
          ? null
          : cleanSafeText(patch.landmark, 'address_landmark', 120, user.id, this.service) || null;
    }
    if (patch.city !== undefined) {
      const city = normalizeCity(patch.city);
      if (!city) {
        throw new AppError({
          status: 400,
          code: 'INVALID_CITY',
          message: `Unsupported city "${patch.city}".`,
        });
      }
      addr.city = city;
      if (patch.lat === undefined && patch.lng === undefined) {
        addr.lat = CITY_CENTROIDS[city].lat;
        addr.lng = CITY_CENTROIDS[city].lng;
      }
    }
    if (patch.lat !== undefined) addr.lat = patch.lat;
    if (patch.lng !== undefined) addr.lng = patch.lng;
    addr.updated_at = this.now().toISOString();

    if (addr.is_active) {
      await this.service.updateProfile(user, {
        address: addr.landmark ? `${addr.address} (${addr.landmark})` : addr.address,
        city: addr.city,
        lat: addr.lat,
        lng: addr.lng,
      });
    }

    return {
      address: addr,
      preferences: this.getDeliveryPreferences(user, addr.id),
    };
  }

  async deleteAddress(user: User, addressId: string) {
    const list = this.ensureAddresses(user);
    const target = this.resolveAddress(user, addressId);
    if (list.length <= 1) {
      throw new AppError({
        status: 400,
        code: 'LAST_ADDRESS_REQUIRED',
        message: 'You must keep at least one saved delivery address.',
      });
    }
    const next = list.filter((a) => a.id !== target.id);
    const fallback = next[0];
    if (!fallback) {
      throw new AppError({
        status: 400,
        code: 'LAST_ADDRESS_REQUIRED',
        message: 'You must keep at least one saved delivery address.',
      });
    }

    this.addressesByUser.set(user.id, next);
    this.prefsByAddress.delete(this.prefKey(user.id, target.id));

    let promotedId: string | null = null;
    if (target.is_active) {
      promotedId = fallback.id;
      await this.activateAddress(user, fallback.id);
    }

    return {
      ok: true,
      deleted_id: target.id,
      active_address_id: promotedId ?? next.find((a) => a.is_active)?.id ?? fallback.id,
    };
  }

  async activateAddress(user: User, addressId: string) {
    const list = this.ensureAddresses(user);
    const target = this.resolveAddress(user, addressId);
    for (const a of list) {
      a.is_active = a.id === target.id;
    }
    target.updated_at = this.now().toISOString();

    const formattedAddress = target.landmark ? `${target.address} (${target.landmark})` : target.address;
    const profile = await this.service.updateProfile(user, {
      address: formattedAddress,
      city: target.city,
      lat: target.lat,
      lng: target.lng,
    });

    this.service.recordAuditEvent(user.id, {
      channel: 'REST',
      action: 'activate_address',
      decision: 'PASS',
      reason: `Switched delivery address to "${target.label}" (${target.city}).`,
    });

    return {
      active_address: target,
      preferences: this.getDeliveryPreferences(user, target.id),
      profile,
    };
  }

  // --- 2. Eco & Delivery Preferences (per address) ---

  getDeliveryPreferences(user: User, addressId = 'active'): EcoDeliveryPreferences {
    const addr = this.resolveAddress(user, addressId);
    const key = this.prefKey(user.id, addr.id);
    let prefs = this.prefsByAddress.get(key);
    if (!prefs) {
      prefs = defaultEcoPrefs(this.now().toISOString());
      this.prefsByAddress.set(key, prefs);
    }
    return prefs;
  }

  updateDeliveryPreferences(
    user: AuthenticatedUser,
    addressId: string,
    patch: {
      cutlery_opt_out?: boolean;
      drop_off_preset?: DropOffPreset;
      drop_off_note?: string | null;
      tip?: TipConfig;
    },
  ) {
    const addr = this.resolveAddress(user, addressId);
    const current = this.getDeliveryPreferences(user, addr.id);
    const next: EcoDeliveryPreferences = {
      ...current,
      updated_at: this.now().toISOString(),
    };

    if (patch.cutlery_opt_out !== undefined) {
      next.cutlery_opt_out = patch.cutlery_opt_out;
    }
    if (patch.drop_off_preset !== undefined) {
      next.drop_off_preset = patch.drop_off_preset;
    }
    if (patch.drop_off_note !== undefined) {
      next.drop_off_note =
        patch.drop_off_note === null
          ? null
          : cleanSafeText(patch.drop_off_note, 'drop_off_note', 140, user.id, this.service) || null;
    }
    if (patch.tip !== undefined) {
      next.tip = normalizeTip(patch.tip);
    }

    this.prefsByAddress.set(this.prefKey(user.id, addr.id), next);
    this.service.recordAuditEvent(user.id, {
      channel: user.isScopedMcpToken ? 'MCP' : 'REST',
      action: 'update_eco_preferences',
      required_scope: 'cart:write',
      token_label: user.tokenLabel,
      decision: 'PASS',
      reason: `Updated delivery preferences for "${addr.label}" (cutlery_opt_out=${next.cutlery_opt_out}, tip=${next.tip.mode}).`,
    });

    return {
      address_id: addr.id,
      address_label: addr.label,
      preferences: next,
    };
  }

  // --- 3. Twiggy One Membership Simulator & Monthly Savings Ledger ---

  getMembershipStatus(user: User) {
    const mem = this.ensureMembership(user.id);
    const plan = MEMBERSHIP_PLANS[mem.plan_id];
    const savings = this.getMonthlySavings(user);
    return {
      membership: {
        ...mem,
        plan,
      },
      available_plans: Object.values(MEMBERSHIP_PLANS),
      tip_presets_flat: [...TIP_PRESETS_FLAT],
      current_month_savings: savings,
    };
  }

  subscribeMembership(user: User, planId: MembershipPlanId, autoRenew = false) {
    const plan = MEMBERSHIP_PLANS[planId];
    if (!plan) {
      throw new AppError({
        status: 400,
        code: 'INVALID_PLAN',
        message: `Unknown membership plan "${planId}".`,
      });
    }
    const current = this.ensureMembership(user.id);
    const now = this.now();
    const expiresAt =
      planId === 'FREE'
        ? null
        : new Date(now.getTime() + plan.duration_months * 30 * 24 * 3600 * 1000).toISOString();

    const updated: UserMembership = {
      plan_id: planId,
      subscribed_at: planId === 'FREE' ? null : now.toISOString(),
      expires_at: expiresAt,
      auto_renew: planId === 'FREE' ? false : autoRenew,
      coin_balance: current.coin_balance,
    };
    this.membershipByUser.set(user.id, updated);

    this.service.recordAuditEvent(user.id, {
      channel: 'REST',
      action: 'membership:subscribe',
      decision: 'PASS',
      reason: `Switched Twiggy One simulator plan to ${plan.name}.`,
    });

    return {
      membership: { ...updated, plan },
      charged_real_money: false,
      note: 'Demo membership simulator: ₹0 real money charged.',
    };
  }

  cancelMembership(user: User) {
    return this.subscribeMembership(user, 'FREE', false);
  }

  getMonthlySavings(user: User, monthKey?: string) {
    const key = monthKey?.trim() || getIstMonthKey(this.now());
    const entries = (this.savingsByUser.get(user.id) ?? []).filter((e) => e.month_key === key);
    const mem = this.ensureMembership(user.id);
    const plan = MEMBERSHIP_PLANS[mem.plan_id];

    const deliveryFeeSaved = round2(entries.reduce((s, e) => s + e.delivery_fee_saved, 0));
    const surgeFeeSaved = round2(entries.reduce((s, e) => s + e.surge_fee_saved, 0));
    const cashbackCoinsEarned = round2(entries.reduce((s, e) => s + e.cashback_coins_earned, 0));
    const totalSaved = round2(deliveryFeeSaved + surgeFeeSaved + cashbackCoinsEarned);
    const monthlyEquivalentPlanCost =
      plan.price_inr > 0 ? round2(plan.price_inr / plan.duration_months) : 0;

    return {
      month_key: key,
      plan_id: mem.plan_id,
      plan_name: plan.name,
      order_count: entries.length,
      delivery_fee_saved: deliveryFeeSaved,
      surge_fee_saved: surgeFeeSaved,
      cashback_coins_earned: cashbackCoinsEarned,
      total_saved: totalSaved,
      coin_balance: mem.coin_balance,
      monthly_equivalent_plan_cost: monthlyEquivalentPlanCost,
      net_savings_after_plan: round2(totalSaved - monthlyEquivalentPlanCost),
      break_even_reached: plan.price_inr === 0 || totalSaved >= monthlyEquivalentPlanCost,
      recent_entries: entries.slice(0, 10),
    };
  }

  async getCheckoutQuote(
    user: User,
    opts?: { surge_fee?: number; include_platform_fee?: boolean; address_id?: string },
  ): Promise<CheckoutQuote> {
    const cart = await this.service.viewCart(user);
    const addr = this.resolveAddress(user, opts?.address_id ?? 'active');
    const prefs = this.getDeliveryPreferences(user, addr.id);
    const mem = this.ensureMembership(user.id);
    const plan = MEMBERSHIP_PLANS[mem.plan_id];

    const subtotal = cart.subtotal;
    const gst = cart.gst;
    const baseDeliveryFee = cart.delivery_fee;
    const rawSurge = opts?.surge_fee ?? 0;
    const baseSurgeFee =
      subtotal > 0 && Number.isFinite(rawSurge) && rawSurge > 0
        ? Math.min(round2(rawSurge), 200)
        : 0;
    const simulatedPlatformFee =
      subtotal > 0 && opts?.include_platform_fee ? SIMULATED_PLATFORM_FEE_INR : 0;

    const withinDistance = cart.distance_km <= plan.max_free_delivery_km;
    const meetsMinOrder =
      plan.free_delivery_min_order !== null && subtotal >= plan.free_delivery_min_order;
    const freeDeliveryUnlocked = subtotal > 0 && meetsMinOrder && withinDistance;
    const freeDeliveryDistanceExceeded =
      subtotal > 0 && plan.free_delivery_min_order !== null && meetsMinOrder && !withinDistance;
    const amountForFreeDelivery =
      subtotal > 0 && plan.free_delivery_min_order !== null && !meetsMinOrder
        ? round2(plan.free_delivery_min_order - subtotal)
        : null;

    const effectiveDeliveryFee = freeDeliveryUnlocked ? 0 : baseDeliveryFee;
    const deliveryFeeSaved = round2(baseDeliveryFee - effectiveDeliveryFee);

    const effectiveSurgeFee = plan.waives_surge ? 0 : baseSurgeFee;
    const surgeFeeSaved = round2(baseSurgeFee - effectiveSurgeFee);

    const tipAmount = computeTipAmount(prefs.tip, subtotal);
    const rawCashback =
      subtotal > 0 && plan.cashback_percent > 0
        ? Math.floor((subtotal * plan.cashback_percent) / 100)
        : 0;
    const cashbackCoinsEarned = Math.min(rawCashback, plan.max_cashback_per_order);
    const totalSaved = round2(deliveryFeeSaved + surgeFeeSaved + cashbackCoinsEarned);

    const baseTotal = round2(subtotal + gst + baseDeliveryFee);
    const adjustedTotal = round2(
      subtotal + gst + effectiveDeliveryFee + effectiveSurgeFee + simulatedPlatformFee + tipAmount,
    );

    return {
      plan_id: plan.id,
      plan_name: plan.name,
      address_id: addr.id,
      address_label: addr.label,
      subtotal,
      gst,
      base_delivery_fee: baseDeliveryFee,
      effective_delivery_fee: effectiveDeliveryFee,
      delivery_fee_saved: deliveryFeeSaved,
      free_delivery_unlocked: freeDeliveryUnlocked,
      amount_for_free_delivery: amountForFreeDelivery,
      free_delivery_distance_exceeded: freeDeliveryDistanceExceeded,
      base_surge_fee: baseSurgeFee,
      effective_surge_fee: effectiveSurgeFee,
      surge_fee_saved: surgeFeeSaved,
      simulated_platform_fee: simulatedPlatformFee,
      tip_amount: tipAmount,
      tip_config: prefs.tip,
      cashback_coins_earned: cashbackCoinsEarned,
      total_saved: totalSaved,
      base_total: baseTotal,
      adjusted_total: adjustedTotal,
      savings_applied: totalSaved > 0,
      delivery_preferences: prefs,
      note:
        'Demo simulator quote: base_total matches the DB order snapshot; Twiggy One fee waivers, cashback coins, and tip are tracked in your simulator ledger.',
    };
  }

  recordOrderSavings(user: User, orderId: string, quote: CheckoutQuote) {
    let seen = this.creditedOrderIds.get(user.id);
    if (!seen) {
      seen = new Set<string>();
      this.creditedOrderIds.set(user.id, seen);
    }
    if (seen.has(orderId)) return null;
    seen.add(orderId);

    if (quote.total_saved <= 0 && quote.cashback_coins_earned <= 0) {
      return null;
    }

    const mem = this.ensureMembership(user.id);
    mem.coin_balance = round2(mem.coin_balance + quote.cashback_coins_earned);

    const entry: SavingsLedgerEntry = {
      id: `SAV-${randomBytes(4).toString('hex').toUpperCase()}`,
      order_id: orderId,
      month_key: getIstMonthKey(this.now()),
      plan_id: quote.plan_id,
      subtotal: quote.subtotal,
      delivery_fee_saved: quote.delivery_fee_saved,
      surge_fee_saved: quote.surge_fee_saved,
      cashback_coins_earned: quote.cashback_coins_earned,
      total_saved: quote.total_saved,
      created_at: this.now().toISOString(),
    };

    const existing = this.savingsByUser.get(user.id) ?? [];
    existing.unshift(entry);
    if (existing.length > MAX_LEDGER_ENTRIES_PER_USER) {
      existing.length = MAX_LEDGER_ENTRIES_PER_USER;
    }
    this.savingsByUser.set(user.id, existing);
    return entry;
  }
}