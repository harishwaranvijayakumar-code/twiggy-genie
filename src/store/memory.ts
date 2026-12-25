import {
  AppError,
  DEFAULT_WALLET_BALANCE,
  type CartRecord,
  type CommerceStore,
  type ConfirmationRecord,
  type Dish,
  type OrderRecord,
  type OrderStatus,
  type PlaceOrderInput,
  type Restaurant,
  type User,
  type UserPreference,
} from '../types.js';

export class MemoryStore implements CommerceStore {
  private restaurants = new Map<string, Restaurant>();
  private dishes = new Map<string, Dish>();
  private users = new Map<string, User>();
  private usersByEmail = new Map<string, string>();
  private tokens = new Map<string, { userId: string; expiresAt: Date }>();
  private carts = new Map<string, CartRecord>();
  private confirmations = new Map<string, ConfirmationRecord>();
  private orders = new Map<string, OrderRecord>();
  private orderByIdem = new Map<string, string>();
  private preferences = new Map<string, Map<string, UserPreference>>();

  async ping(): Promise<boolean> {
    return true;
  }

  async seedCatalog(restaurants: Restaurant[], dishes: Dish[]): Promise<void> {
    for (const r of restaurants) this.restaurants.set(r.id, structuredClone(r));
    for (const d of dishes) this.dishes.set(d.id, structuredClone(d));
  }

  async getCatalogCounts(): Promise<{ restaurants: number; dishes: number }> {
    return { restaurants: this.restaurants.size, dishes: this.dishes.size };
  }

  async listRestaurants(): Promise<Restaurant[]> {
    return [...this.restaurants.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  async getRestaurant(id: string): Promise<Restaurant | null> {
    return this.restaurants.get(id) ?? null;
  }

  async listDishesByRestaurant(restaurantId: string): Promise<Dish[]> {
    return [...this.dishes.values()]
      .filter((d) => d.restaurant_id === restaurantId)
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  async listAllDishes(): Promise<Dish[]> {
    return [...this.dishes.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  async getDish(id: string): Promise<Dish | null> {
    return this.dishes.get(id) ?? null;
  }

  async getDishesByIds(ids: string[]): Promise<Dish[]> {
    return ids.map((id) => this.dishes.get(id)).filter((d): d is Dish => Boolean(d));
  }

  async createUser(user: User): Promise<User> {
    const email = user.email.trim().toLowerCase();
    if (this.usersByEmail.has(email)) {
      throw new AppError({
        status: 409,
        code: 'EMAIL_EXISTS',
        message: 'An account with this email already exists.',
      });
    }
    const walletBalance =
      typeof user.wallet_balance === 'number' && Number.isFinite(user.wallet_balance)
        ? Math.max(0, Math.round(user.wallet_balance))
        : DEFAULT_WALLET_BALANCE;
    const stored: User = {
      ...structuredClone(user),
      email,
      wallet_balance: walletBalance,
    };
    this.users.set(stored.id, stored);
    this.usersByEmail.set(email, stored.id);
    return structuredClone(stored);
  }

  async findUserByEmail(email: string): Promise<User | null> {
    const id = this.usersByEmail.get(email.trim().toLowerCase());
    if (!id) return null;
    const u = this.users.get(id);
    return u ? structuredClone(u) : null;
  }

  async findUserById(id: string): Promise<User | null> {
    const u = this.users.get(id);
    return u ? structuredClone(u) : null;
  }

  async updateUserProfile(
    id: string,
    patch: Partial<Pick<User, 'name' | 'address' | 'city' | 'lat' | 'lng' | 'diet' | 'allergens' | 'default_budget'>>,
  ): Promise<User | null> {
    const u = this.users.get(id);
    if (!u) return null;
    Object.assign(u, structuredClone(patch));
    return structuredClone(u);
  }

  async getWalletBalance(userId: string): Promise<number> {
    const u = this.users.get(userId);
    if (!u) {
      throw new AppError({ status: 404, code: 'USER_NOT_FOUND', message: 'User not found.' });
    }
    return u.wallet_balance;
  }

  async debitWallet(userId: string, amount: number): Promise<number | null> {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new AppError({
        status: 400,
        code: 'INVALID_AMOUNT',
        message: 'Wallet debit amount must be a non-negative number.',
      });
    }
    const amt = Math.round(amount);
    const u = this.users.get(userId);
    if (!u) {
      throw new AppError({ status: 404, code: 'USER_NOT_FOUND', message: 'User not found.' });
    }
    if (amt === 0) return u.wallet_balance;
    if (u.wallet_balance < amt) return null;
    u.wallet_balance -= amt;
    return u.wallet_balance;
  }

  async creditWallet(userId: string, amount: number): Promise<number> {
    if (!Number.isFinite(amount) || amount < 0) {
      throw new AppError({
        status: 400,
        code: 'INVALID_AMOUNT',
        message: 'Wallet credit amount must be a non-negative number.',
      });
    }
    const amt = Math.round(amount);
    const u = this.users.get(userId);
    if (!u) {
      throw new AppError({ status: 404, code: 'USER_NOT_FOUND', message: 'User not found.' });
    }
    u.wallet_balance += amt;
    return u.wallet_balance;
  }

  async saveToken(tokenHash: string, userId: string, expiresAt: Date): Promise<void> {
    this.tokens.set(tokenHash, { userId, expiresAt });
  }

  async findUserByTokenHash(tokenHash: string, now: Date): Promise<User | null> {
    const entry = this.tokens.get(tokenHash);
    if (!entry || entry.expiresAt.getTime() <= now.getTime()) return null;
    return this.findUserById(entry.userId);
  }

  async deleteToken(tokenHash: string): Promise<void> {
    this.tokens.delete(tokenHash);
  }

  async getCart(userId: string): Promise<CartRecord> {
    const existing = this.carts.get(userId);
    if (existing) return structuredClone(existing);
    return { user_id: userId, restaurant_id: null, items: [], updated_at: new Date() };
  }

  async setCartItem(userId: string, restaurantId: string, dishId: string, quantity: number): Promise<CartRecord> {
    const cart = this.carts.get(userId) ?? {
      user_id: userId,
      restaurant_id: restaurantId,
      items: [],
      updated_at: new Date(),
    };
    cart.restaurant_id = restaurantId;
    const idx = cart.items.findIndex((i) => i.dish_id === dishId);
    if (idx >= 0) {
      cart.items[idx]!.quantity = quantity;
    } else {
      cart.items.push({ dish_id: dishId, quantity });
    }
    cart.updated_at = new Date();
    this.carts.set(userId, cart);
    return structuredClone(cart);
  }

  async removeCartItem(userId: string, dishId: string): Promise<CartRecord> {
    const cart = this.carts.get(userId);
    if (!cart) return this.getCart(userId);
    cart.items = cart.items.filter((i) => i.dish_id !== dishId);
    if (cart.items.length === 0) cart.restaurant_id = null;
    cart.updated_at = new Date();
    return structuredClone(cart);
  }

  async clearCart(userId: string): Promise<CartRecord> {
    const empty: CartRecord = { user_id: userId, restaurant_id: null, items: [], updated_at: new Date() };
    this.carts.set(userId, empty);
    return structuredClone(empty);
  }

  async saveConfirmation(record: ConfirmationRecord): Promise<ConfirmationRecord> {
    this.confirmations.set(record.confirmation_id, structuredClone(record));
    return structuredClone(record);
  }

  async getConfirmation(confirmationId: string, userId: string): Promise<ConfirmationRecord | null> {
    const c = this.confirmations.get(confirmationId);
    if (!c || c.user_id !== userId) return null;
    return structuredClone(c);
  }

  async invalidateConfirmations(userId: string, now: Date): Promise<void> {
    for (const c of this.confirmations.values()) {
      if (c.user_id === userId && !c.used_at && c.expires_at > now) {
        c.expires_at = new Date(now.getTime() - 1000);
      }
    }
  }

  async findOrderByIdempotency(userId: string, key: string): Promise<OrderRecord | null> {
    const oid = this.orderByIdem.get(`${userId}:${key}`);
    if (!oid) return null;
    const o = this.orders.get(oid);
    return o ? structuredClone(o) : null;
  }

  async placeOrderAtomic(input: PlaceOrderInput): Promise<{ order: OrderRecord; replayed: boolean }> {
    if (input.idempotencyKey) {
      const existing = await this.findOrderByIdempotency(input.userId, input.idempotencyKey);
      if (existing) return { order: existing, replayed: true };
    }
    const user = this.users.get(input.userId);
    if (!user) throw new AppError({ status: 401, code: 'UNAUTHORIZED', message: 'User not found.' });

    const conf = this.confirmations.get(input.confirmationId);
    if (!conf || conf.user_id !== input.userId) {
      throw new AppError({
        status: 404,
        code: 'CONFIRMATION_NOT_FOUND',
        message: 'Confirmation ID not found for this user. Call preview_order first.',
      });
    }

    // Check already-used confirmation before cart state so replays return 409 instead of EMPTY_CART
    if (conf.used_at) {
      if (input.idempotencyKey) {
        const existing = await this.findOrderByIdempotency(input.userId, input.idempotencyKey);
        if (existing) return { order: existing, replayed: true };
      }
      throw new AppError({
        status: 409,
        code: 'CONFIRMATION_ALREADY_USED',
        message: 'Confirmation ID has already been used.',
      });
    }

    const cart = await this.getCart(input.userId);
    if (!cart.restaurant_id || cart.items.length === 0) {
      throw new AppError({ status: 400, code: 'EMPTY_CART', message: 'Cart is empty.' });
    }
    const restaurant = this.restaurants.get(cart.restaurant_id);
    if (!restaurant) {
      throw new AppError({ status: 404, code: 'RESTAURANT_NOT_FOUND', message: 'Restaurant not found.' });
    }
    const dishesById = new Map<string, Dish>();
    for (const item of cart.items) {
      const d = this.dishes.get(item.dish_id);
      if (d) dishesById.set(d.id, d);
    }

    const computed = input.validateSnapshot({ user, cart, restaurant, dishesById, confirmation: conf });

    conf.used_at = input.now;
    for (const c of this.confirmations.values()) {
      if (
        c.user_id === input.userId &&
        c.confirmation_id !== conf.confirmation_id &&
        !c.used_at &&
        c.expires_at > input.now
      ) {
        c.expires_at = new Date(input.now.getTime() - 1000);
      }
    }

    const order: OrderRecord = {
      id: input.newOrderId,
      user_id: input.userId,
      restaurant_id: restaurant.id,
      confirmation_id: conf.confirmation_id,
      idempotency_key: input.idempotencyKey ?? null,
      payment_method: input.paymentMethod ?? null,
      payment_intent_id: input.paymentIntentId ?? null,
      payment_reference: input.paymentReference ?? null,
      items: computed.items,
      subtotal: computed.subtotal,
      gst: computed.gst,
      delivery_fee: computed.delivery_fee,
      total: computed.total,
      delivery_address: user.address,
      eta_minutes: computed.eta_minutes,
      status: 'PLACED',
      placed_at: input.now,
      cancelled_at: null,
    };

    this.orders.set(order.id, order);
    if (input.idempotencyKey) this.orderByIdem.set(`${input.userId}:${input.idempotencyKey}`, order.id);
    await this.clearCart(input.userId);
    return { order: structuredClone(order), replayed: false };
  }

  async listOrdersByUser(userId: string): Promise<OrderRecord[]> {
    return [...this.orders.values()]
      .filter((o) => o.user_id === userId)
      .sort((a, b) => b.placed_at.getTime() - a.placed_at.getTime())
      .map((o) => structuredClone(o));
  }

  async getOrderById(orderId: string, userId: string): Promise<OrderRecord | null> {
    const o = this.orders.get(orderId);
    if (!o || o.user_id !== userId) return null;
    return structuredClone(o);
  }

  async updateOrderStatus(
    orderId: string,
    userId: string,
    status: OrderStatus,
    cancelledAt?: Date,
  ): Promise<OrderRecord | null> {
    const o = this.orders.get(orderId);
    if (!o || o.user_id !== userId) return null;

    if (status === 'CANCELLED') {
      if (o.status !== 'PLACED' && o.status !== 'ACCEPTED') {
        throw new AppError({
          status: 409,
          code: 'ORDER_NOT_CANCELLABLE',
          message: `Order ${orderId} cannot be cancelled in status ${o.status}.`,
          details: { status: o.status },
        });
      }
      o.status = 'CANCELLED';
      o.cancelled_at = cancelledAt ?? o.cancelled_at ?? new Date();
      return structuredClone(o);
    }

    if (o.status === 'CANCELLED' || o.status === 'DELIVERED') {
      return structuredClone(o);
    }

    o.status = status;
    if (cancelledAt) o.cancelled_at = cancelledAt;
    return structuredClone(o);
  }

  async getPreferences(userId: string): Promise<UserPreference[]> {
    const map = this.preferences.get(userId);
    if (!map) return [];
    return [...map.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((p) => structuredClone(p));
  }

  async setPreference(userId: string, key: string, value: string, now: Date): Promise<UserPreference> {
    const map = this.preferences.get(userId) ?? new Map<string, UserPreference>();
    const entry: UserPreference = { key, value, updated_at: now };
    map.set(key, entry);
    this.preferences.set(userId, map);
    return structuredClone(entry);
  }

  async close(): Promise<void> {}
}