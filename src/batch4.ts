import { randomBytes } from 'node:crypto';
import {
  computeTotals,
  detectInjectionInText,
  sanitizeUntrustedText,
} from './domain.js';
import type { AuthenticatedUser, CommerceService } from './service.js';
import { AppError, type User } from './types.js';

export type SplitMode = 'EVEN' | 'ITEMIZED' | 'CUSTOM_PERCENT';

export type GroupCartItem = {
  id: string;
  participant_name: string;
  dish_id: string;
  dish_name: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  added_at: string;
};

export type GroupOrderRoom = {
  code: string;
  host_user_id: string;
  title: string;
  restaurant_id: string | null;
  restaurant_name: string | null;
  status: 'OPEN' | 'LOCKED';
  participants: string[];
  items: GroupCartItem[];
  created_at: string;
  updated_at: string;
};

export type PromoRule = {
  code: string;
  title: string;
  description: string;
  min_subtotal: number;
  discount_type: 'PERCENT' | 'FLAT';
  discount_value: number;
  max_discount: number;
  first_order_only?: boolean;
};

const PROMO_CATALOG: ReadonlyArray<PromoRule> = [
  {
    code: 'WELCOME50',
    title: '50% off up to ₹120',
    description: 'First-order welcome discount on orders above ₹199.',
    min_subtotal: 199,
    discount_type: 'PERCENT',
    discount_value: 50,
    max_discount: 120,
    first_order_only: true,
  },
  {
    code: 'FLAT100',
    title: 'Flat ₹100 off',
    description: 'Save ₹100 on orders of ₹499 or more.',
    min_subtotal: 499,
    discount_type: 'FLAT',
    discount_value: 100,
    max_discount: 100,
  },
  {
    code: 'FEAST20',
    title: '20% off up to ₹200',
    description: 'Great for group orders above ₹699.',
    min_subtotal: 699,
    discount_type: 'PERCENT',
    discount_value: 20,
    max_discount: 200,
  },
  {
    code: 'LUNCH60',
    title: 'Flat ₹60 off',
    description: 'Quick lunch saver on orders above ₹249.',
    min_subtotal: 249,
    discount_type: 'FLAT',
    discount_value: 60,
    max_discount: 60,
  },
  {
    code: 'TWIGGYONE',
    title: '15% off up to ₹150',
    description: 'Member perk discount on orders above ₹299.',
    min_subtotal: 299,
    discount_type: 'PERCENT',
    discount_value: 15,
    max_discount: 150,
  },
];

const MAX_ROOMS_PER_HOST = 10;
const MAX_PARTICIPANTS = 12;
const MAX_ITEMS_PER_ROOM = 40;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function generateRoomCode(): string {
  return `GRP-${randomBytes(3).toString('hex').toUpperCase()}`;
}

export class Batch4Features {
  private readonly rooms = new Map<string, GroupOrderRoom>();

  constructor(
    private readonly service: CommerceService,
    private readonly now: () => Date,
  ) {}

  // --- 1. Group Order Carts ---

  private getRoomOrThrow(codeRaw: string): GroupOrderRoom {
    const code = codeRaw.trim().toUpperCase();
    const room = this.rooms.get(code);
    if (!room) {
      throw new AppError({
        status: 404,
        code: 'GROUP_ROOM_NOT_FOUND',
        message: `Group order room ${code} not found.`,
      });
    }
    return room;
  }

  private assertHostOrThrow(room: GroupOrderRoom, user: User) {
    if (room.host_user_id !== user.id) {
      throw new AppError({
        status: 403,
        code: 'NOT_GROUP_HOST',
        message: 'Only the group order host can perform this action.',
      });
    }
  }

  private sanitizeLabel(raw: string, fallback: string, maxLen: number): string {
    if (detectInjectionInText(raw)) {
      throw new AppError({
        status: 400,
        code: 'UNSAFE_INPUT',
        message: 'Input rejected by safety filter.',
      });
    }
    const clean = sanitizeUntrustedText(raw).trim().slice(0, maxLen);
    return clean || fallback;
  }

  private summarizeRoom(room: GroupOrderRoom) {
    const subtotal = round2(room.items.reduce((s, item) => s + item.line_total, 0));
    const totals = computeTotals(subtotal);
    return {
      ...room,
      participant_count: room.participants.length,
      item_count: room.items.reduce((s, item) => s + item.quantity, 0),
      ...totals,
    };
  }

  createGroupRoom(user: AuthenticatedUser, input: { title?: string; host_name?: string }) {
    let hostRoomCount = 0;
    for (const r of this.rooms.values()) {
      if (r.host_user_id === user.id) hostRoomCount += 1;
    }
    if (hostRoomCount >= MAX_ROOMS_PER_HOST) {
      throw new AppError({
        status: 400,
        code: 'TOO_MANY_GROUP_ROOMS',
        message: `Maximum ${MAX_ROOMS_PER_HOST} active group rooms allowed per user.`,
      });
    }

    const title = this.sanitizeLabel(input.title ?? 'Team Lunch', 'Team Lunch', 60);
    const hostName = this.sanitizeLabel(input.host_name ?? user.name, 'Host', 40);
    const nowIso = this.now().toISOString();
    const code = generateRoomCode();

    const room: GroupOrderRoom = {
      code,
      host_user_id: user.id,
      title,
      restaurant_id: null,
      restaurant_name: null,
      status: 'OPEN',
      participants: [hostName],
      items: [],
      created_at: nowIso,
      updated_at: nowIso,
    };

    this.rooms.set(code, room);
    this.service.recordAuditEvent(user.id, {
      channel: user.isScopedMcpToken ? 'MCP' : 'REST',
      action: 'group_order:create',
      required_scope: 'cart:write',
      token_label: user.tokenLabel,
      decision: 'PASS',
      reason: `Created group order room ${code}.`,
    });

    return { room: this.summarizeRoom(room) };
  }

  listGroupRooms(user: User) {
    const rooms = [...this.rooms.values()]
      .filter((r) => r.host_user_id === user.id)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .map((r) => this.summarizeRoom(r));
    return { total: rooms.length, rooms };
  }

  getGroupRoom(user: User, code: string) {
    const room = this.getRoomOrThrow(code);
    this.assertHostOrThrow(room, user);
    return { room: this.summarizeRoom(room) };
  }

  joinGroupRoom(user: User, code: string, participantName: string) {
    const room = this.getRoomOrThrow(code);
    this.assertHostOrThrow(room, user);
    if (room.status !== 'OPEN') {
      throw new AppError({
        status: 409,
        code: 'GROUP_ROOM_LOCKED',
        message: `Group room ${room.code} is locked.`,
      });
    }
    const cleanName = this.sanitizeLabel(participantName, '', 40);
    if (!cleanName) {
      throw new AppError({
        status: 400,
        code: 'INVALID_PARTICIPANT',
        message: 'Participant name is required.',
      });
    }
    if (!room.participants.some((p) => p.toLowerCase() === cleanName.toLowerCase())) {
      if (room.participants.length >= MAX_PARTICIPANTS) {
        throw new AppError({
          status: 400,
          code: 'GROUP_ROOM_FULL',
          message: `Maximum ${MAX_PARTICIPANTS} participants allowed.`,
        });
      }
      room.participants.push(cleanName);
      room.updated_at = this.now().toISOString();
    }
    return { room: this.summarizeRoom(room) };
  }

  async addItemToGroupRoom(
    user: AuthenticatedUser,
    code: string,
    input: { participant_name: string; dish_id: string; quantity?: number },
  ) {
    const room = this.getRoomOrThrow(code);
    this.assertHostOrThrow(room, user);
    if (room.status !== 'OPEN') {
      throw new AppError({
        status: 409,
        code: 'GROUP_ROOM_LOCKED',
        message: `Group room ${room.code} is locked.`,
      });
    }
    if (room.items.length >= MAX_ITEMS_PER_ROOM) {
      throw new AppError({
        status: 400,
        code: 'GROUP_ROOM_ITEMS_LIMIT',
        message: `Maximum ${MAX_ITEMS_PER_ROOM} line items allowed per group room.`,
      });
    }

    const quantity = input.quantity ?? 1;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
      throw new AppError({
        status: 400,
        code: 'INVALID_QUANTITY',
        message: 'Quantity must be an integer between 1 and 20.',
      });
    }

    const participantName = this.sanitizeLabel(input.participant_name, '', 40);
    if (!participantName) {
      throw new AppError({
        status: 400,
        code: 'INVALID_PARTICIPANT',
        message: 'Participant name is required.',
      });
    }

    const dish = await this.service.store.getDish(input.dish_id.trim());
    if (!dish) {
      throw new AppError({
        status: 404,
        code: 'DISH_NOT_FOUND',
        message: `Dish ${input.dish_id} not found.`,
      });
    }
    const restaurant = await this.service.store.getRestaurant(dish.restaurant_id);
    if (!restaurant) {
      throw new AppError({
        status: 404,
        code: 'RESTAURANT_NOT_FOUND',
        message: `Restaurant ${dish.restaurant_id} not found.`,
      });
    }
    if (!restaurant.is_open) {
      throw new AppError({
        status: 422,
        code: 'RESTAURANT_CLOSED',
        message: `${sanitizeUntrustedText(restaurant.name)} is currently closed.`,
      });
    }

    if (room.restaurant_id && room.restaurant_id !== restaurant.id) {
      throw new AppError({
        status: 409,
        code: 'RESTAURANT_MISMATCH',
        message: `Group room is already bound to ${room.restaurant_id}.`,
      });
    }

    room.restaurant_id = restaurant.id;
    room.restaurant_name = sanitizeUntrustedText(restaurant.name);

    if (!room.participants.some((p) => p.toLowerCase() === participantName.toLowerCase())) {
      if (room.participants.length >= MAX_PARTICIPANTS) {
        throw new AppError({
          status: 400,
          code: 'GROUP_ROOM_FULL',
          message: `Maximum ${MAX_PARTICIPANTS} participants allowed.`,
        });
      }
      room.participants.push(participantName);
    }

    const item: GroupCartItem = {
      id: `GI-${randomBytes(3).toString('hex').toUpperCase()}`,
      participant_name: participantName,
      dish_id: dish.id,
      dish_name: sanitizeUntrustedText(dish.name),
      unit_price: dish.price,
      quantity,
      line_total: round2(dish.price * quantity),
      added_at: this.now().toISOString(),
    };
    room.items.push(item);
    room.updated_at = this.now().toISOString();

    return { added_item: item, room: this.summarizeRoom(room) };
  }

  lockGroupRoom(user: AuthenticatedUser, code: string) {
    const room = this.getRoomOrThrow(code);
    this.assertHostOrThrow(room, user);
    room.status = 'LOCKED';
    room.updated_at = this.now().toISOString();
    return { room: this.summarizeRoom(room) };
  }

  // --- 2. Bill Splitter ---

  splitGroupBill(
    user: User,
    code: string,
    input: { mode: SplitMode; custom_percents?: Record<string, number> },
  ) {
    const room = this.getRoomOrThrow(code);
    this.assertHostOrThrow(room, user);

    const summary = this.summarizeRoom(room);
    const participants = room.participants.length > 0 ? room.participants : [user.name];
    const total = summary.total;
    const extraFees = round2(total - summary.subtotal);

    const shares: Array<{
      participant_name: string;
      items_subtotal_inr: number;
      fees_and_gst_inr: number;
      total_owed_inr: number;
      share_pct: number;
    }> = [];

    if (input.mode === 'EVEN') {
      const n = participants.length;
      const base = Math.floor((total * 100) / n) / 100;
      const remainder = round2(total - base * n);
      participants.forEach((name, idx) => {
        const owed = idx === 0 ? round2(base + remainder) : base;
        shares.push({
          participant_name: name,
          items_subtotal_inr: round2(summary.subtotal / n),
          fees_and_gst_inr: round2(extraFees / n),
          total_owed_inr: owed,
          share_pct: total > 0 ? round2((owed / total) * 100) : round2(100 / n),
        });
      });
    } else if (input.mode === 'ITEMIZED') {
      const subMap = new Map<string, number>();
      for (const p of participants) subMap.set(p, 0);
      for (const item of room.items) {
        const key =
          participants.find((p) => p.toLowerCase() === item.participant_name.toLowerCase()) ??
          item.participant_name;
        subMap.set(key, round2((subMap.get(key) ?? 0) + item.line_total));
      }

      let allocated = 0;
      participants.forEach((name, idx) => {
        const itemSub = subMap.get(name) ?? 0;
        const ratio = summary.subtotal > 0 ? itemSub / summary.subtotal : 1 / participants.length;
        const fees = round2(extraFees * ratio);
        let owed = round2(itemSub + fees);
        if (idx === participants.length - 1) {
          owed = round2(total - allocated);
        } else {
          allocated = round2(allocated + owed);
        }
        shares.push({
          participant_name: name,
          items_subtotal_inr: itemSub,
          fees_and_gst_inr: fees,
          total_owed_inr: owed,
          share_pct: total > 0 ? round2((owed / total) * 100) : 0,
        });
      });
    } else {
      const map = input.custom_percents ?? {};
      const sumPct = participants.reduce((s, name) => s + (map[name] ?? 0), 0);
      if (Math.abs(sumPct - 100) > 0.5) {
        throw new AppError({
          status: 400,
          code: 'INVALID_SPLIT_PERCENTAGES',
          message: `custom_percents must sum to 100% (got ${round2(sumPct)}%).`,
        });
      }
      let allocated = 0;
      participants.forEach((name, idx) => {
        const pct = map[name] ?? 0;
        let owed = round2((total * pct) / 100);
        if (idx === participants.length - 1) {
          owed = round2(total - allocated);
        } else {
          allocated = round2(allocated + owed);
        }
        shares.push({
          participant_name: name,
          items_subtotal_inr: round2((summary.subtotal * pct) / 100),
          fees_and_gst_inr: round2((extraFees * pct) / 100),
          total_owed_inr: owed,
          share_pct: round2(pct),
        });
      });
    }

    return {
      room_code: room.code,
      mode: input.mode,
      subtotal_inr: summary.subtotal,
      gst_inr: summary.gst,
      delivery_fee_inr: summary.delivery_fee,
      grand_total_inr: total,
      shares,
    };
  }

  // --- 3. Coupons & Promo Code Simulator ---

  listCoupons() {
    return {
      total: PROMO_CATALOG.length,
      coupons: PROMO_CATALOG,
    };
  }

  async applyCouponPreview(user: User, rawCode: string, explicitSubtotal?: number) {
    const code = rawCode.trim().toUpperCase();
    const rule = PROMO_CATALOG.find((c) => c.code === code);
    if (!rule) {
      throw new AppError({
        status: 404,
        code: 'COUPON_NOT_FOUND',
        message: `Coupon code "${code}" is invalid or expired.`,
      });
    }

    const cart = await this.service.viewCart(user);
    const subtotal = explicitSubtotal !== undefined ? round2(explicitSubtotal) : cart.subtotal;

    if (subtotal < rule.min_subtotal) {
      return {
        valid: false,
        code: rule.code,
        reason: `Add ₹${round2(rule.min_subtotal - subtotal)} more to unlock ${rule.code} (minimum subtotal ₹${rule.min_subtotal}).`,
        subtotal_inr: subtotal,
        discount_inr: 0,
        final_total_estimate_inr: computeTotals(subtotal).total,
      };
    }

    if (rule.first_order_only) {
      const orders = await this.service.store.listOrdersByUser(user.id);
      if (orders.length > 0) {
        return {
          valid: false,
          code: rule.code,
          reason: `${rule.code} is only valid on your first order.`,
          subtotal_inr: subtotal,
          discount_inr: 0,
          final_total_estimate_inr: computeTotals(subtotal).total,
        };
      }
    }

    const rawDiscount =
      rule.discount_type === 'PERCENT'
        ? (subtotal * rule.discount_value) / 100
        : rule.discount_value;
    const discount = round2(Math.min(rawDiscount, rule.max_discount, subtotal));
    const baseTotals = computeTotals(subtotal);

    return {
      valid: true,
      code: rule.code,
      title: rule.title,
      subtotal_inr: subtotal,
      discount_inr: discount,
      original_total_inr: baseTotals.total,
      final_total_estimate_inr: round2(Math.max(0, baseTotals.total - discount)),
      simulated_only: true,
    };
  }
}