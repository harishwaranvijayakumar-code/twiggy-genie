import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import {
  AppError,
  DEFAULT_WALLET_BALANCE,
  type CartRecord,
  type CommerceStore,
  type ConfirmationRecord,
  type Dish,
  type OrderItemSnapshot,
  type OrderRecord,
  type OrderStatus,
  type PlaceOrderInput,
  type Restaurant,
  type User,
  type UserPreference,
} from '../types.js';

const { Pool } = pg;

const ALLOWED_PROFILE_COLUMNS = [
  'name',
  'address',
  'city',
  'lat',
  'lng',
  'diet',
  'allergens',
  'default_budget',
] as const;

function mapRestaurant(row: Record<string, any>): Restaurant {
  return {
    ...row,
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    description: row.description,
    lat: Number(row.lat),
    lng: Number(row.lng),
    rating: Number(row.rating),
    open_hours: row.open_hours,
    is_open: Boolean(row.is_open),
    price_band: Number(row.price_band),
  };
}

function mapDish(row: Record<string, any>): Dish {
  return {
    ...row,
    id: row.id,
    restaurant_id: row.restaurant_id,
    name: row.name,
    veg_type: row.veg_type,
    jain_friendly: Boolean(row.jain_friendly),
    spice_level: Number(row.spice_level),
    allergens: row.allergens ?? [],
    price: Number(row.price),
    prep_minutes: Number(row.prep_minutes),
    rating: Number(row.rating),
  };
}

function mapUser(row: Record<string, any>): User {
  return {
    id: row.id,
    email: row.email,
    password_hash: row.password_hash,
    name: row.name,
    address: row.address,
    city: row.city,
    lat: Number(row.lat),
    lng: Number(row.lng),
    diet: row.diet,
    allergens: row.allergens ?? [],
    default_budget: row.default_budget == null ? null : Number(row.default_budget),
    wallet_balance:
      row.wallet_balance == null ? DEFAULT_WALLET_BALANCE : Number(row.wallet_balance),
    is_eval: Boolean(row.is_eval),
    is_guest: Boolean(row.is_guest),
    created_at: new Date(row.created_at),
  };
}

function mapOrder(row: Record<string, any>): OrderRecord {
  return {
    id: row.id,
    user_id: row.user_id,
    restaurant_id: row.restaurant_id,
    confirmation_id: row.confirmation_id ?? null,
    idempotency_key: row.idempotency_key ?? null,
    payment_method: row.payment_method ?? null,
    payment_intent_id: row.payment_intent_id ?? null,
    payment_reference: row.payment_reference ?? null,
    items: (row.items_json ?? []) as OrderItemSnapshot[],
    subtotal: Number(row.subtotal),
    gst: Number(row.gst),
    delivery_fee: Number(row.delivery_fee),
    total: Number(row.total),
    delivery_address: row.delivery_address,
    eta_minutes: Number(row.eta_minutes),
    status: row.status,
    placed_at: new Date(row.placed_at),
    cancelled_at: row.cancelled_at ? new Date(row.cancelled_at) : null,
  };
}

function mapConfirmation(row: Record<string, any>): ConfirmationRecord {
  return {
    confirmation_id: row.confirmation_id,
    user_id: row.user_id,
    cart_hash: row.cart_hash,
    address_hash: row.address_hash,
    stage: Number(row.stage) as 1 | 2,
    requires_reconfirmation: Boolean(row.requires_reconfirmation),
    computed_total: Number(row.computed_total),
    parent_confirmation_id: row.parent_confirmation_id ?? null,
    expires_at: new Date(row.expires_at),
    used_at: row.used_at ? new Date(row.used_at) : null,
    created_at: new Date(row.created_at),
  };
}

export class PostgresStore implements CommerceStore {
  private pool: pg.Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 15_000,
    });
    // Prevent unhandled idle connection errors (common on serverless Postgres like Neon) from crashing Node
    this.pool.on('error', (err) => {
      console.warn('[postgres] idle client error:', err.message.replace(/\s+/g, ' '));
    });
  }

  async migrate(migrationsDir = join(process.cwd(), 'migrations')): Promise<void> {
    const files = readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort((a, b) => a.localeCompare(b));
    for (const file of files) {
      const sql = readFileSync(join(migrationsDir, file), 'utf8');
      await this.pool.query(sql);
    }

    // Idempotent additive migrations for wallet balance & order payment metadata
    await this.pool.query(
      'ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_balance INTEGER NOT NULL DEFAULT 2500',
    );
    await this.pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method TEXT');
    await this.pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_intent_id TEXT');
    await this.pool.query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_reference TEXT');
  }

  async ping(): Promise<boolean> {
    await this.pool.query('SELECT 1');
    return true;
  }

  async seedCatalog(restaurants: Restaurant[], dishes: Dish[]): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Batch restaurants in chunks of 100 for fast Neon startup
      for (let i = 0; i < restaurants.length; i += 100) {
        const chunk = restaurants.slice(i, i + 100);
        const values: unknown[] = [];
        const placeholders = chunk.map((r, idx) => {
          const b = idx * 11;
          values.push(
            r.id, r.name, r.city, r.cuisine, r.description,
            r.lat, r.lng, r.rating, r.open_hours, r.is_open, r.price_band,
          );
          return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10},$${b + 11})`;
        });
        await client.query(
          `INSERT INTO restaurants (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
           VALUES ${placeholders.join(',')}
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name, city = EXCLUDED.city, cuisine = EXCLUDED.cuisine,
             description = EXCLUDED.description, lat = EXCLUDED.lat, lng = EXCLUDED.lng,
             rating = EXCLUDED.rating, open_hours = EXCLUDED.open_hours,
             is_open = EXCLUDED.is_open, price_band = EXCLUDED.price_band`,
          values,
        );
      }
      // Batch dishes in chunks of 250 for fast Neon startup
      for (let i = 0; i < dishes.length; i += 250) {
        const chunk = dishes.slice(i, i + 250);
        const values: unknown[] = [];
        const placeholders = chunk.map((d, idx) => {
          const b = idx * 10;
          values.push(
            d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
            d.spice_level, d.allergens, d.price, d.prep_minutes, d.rating,
          );
          return `($${b + 1},$${b + 2},$${b + 3},$${b + 4},$${b + 5},$${b + 6},$${b + 7},$${b + 8},$${b + 9},$${b + 10})`;
        });
        await client.query(
          `INSERT INTO dishes (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
           VALUES ${placeholders.join(',')}
           ON CONFLICT (id) DO UPDATE SET
             restaurant_id = EXCLUDED.restaurant_id, name = EXCLUDED.name, veg_type = EXCLUDED.veg_type,
             jain_friendly = EXCLUDED.jain_friendly, spice_level = EXCLUDED.spice_level,
             allergens = EXCLUDED.allergens, price = EXCLUDED.price,
             prep_minutes = EXCLUDED.prep_minutes, rating = EXCLUDED.rating`,
          values,
        );
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async getCatalogCounts(): Promise<{ restaurants: number; dishes: number }> {
    const r = await this.pool.query('SELECT COUNT(*)::int AS c FROM restaurants');
    const d = await this.pool.query('SELECT COUNT(*)::int AS c FROM dishes');
    return { restaurants: r.rows[0].c, dishes: d.rows[0].c };
  }

  async listRestaurants(): Promise<Restaurant[]> {
    const { rows } = await this.pool.query('SELECT * FROM restaurants ORDER BY id ASC');
    return rows.map(mapRestaurant);
  }

  async getRestaurant(id: string): Promise<Restaurant | null> {
    const { rows } = await this.pool.query('SELECT * FROM restaurants WHERE id = $1', [id]);
    return rows[0] ? mapRestaurant(rows[0]) : null;
  }

  async listDishesByRestaurant(restaurantId: string): Promise<Dish[]> {
    const { rows } = await this.pool.query('SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY id ASC', [restaurantId]);
    return rows.map(mapDish);
  }

  async listAllDishes(): Promise<Dish[]> {
    const { rows } = await this.pool.query('SELECT * FROM dishes ORDER BY id ASC');
    return rows.map(mapDish);
  }

  async getDish(id: string): Promise<Dish | null> {
    const { rows } = await this.pool.query('SELECT * FROM dishes WHERE id = $1', [id]);
    return rows[0] ? mapDish(rows[0]) : null;
  }

  async getDishesByIds(ids: string[]): Promise<Dish[]> {
    if (ids.length === 0) return [];
    const { rows } = await this.pool.query('SELECT * FROM dishes WHERE id = ANY($1::text[])', [ids]);
    return rows.map(mapDish);
  }

  async createUser(user: User): Promise<User> {
    const walletBalance =
      typeof user.wallet_balance === 'number' && Number.isFinite(user.wallet_balance)
        ? Math.max(0, Math.round(user.wallet_balance))
        : DEFAULT_WALLET_BALANCE;
    try {
      const { rows } = await this.pool.query(
        `INSERT INTO users (
           id, email, password_hash, name, address, city, lat, lng,
           diet, allergens, default_budget, wallet_balance, is_eval, is_guest
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
        [
          user.id, user.email.trim().toLowerCase(), user.password_hash, user.name, user.address,
          user.city, user.lat, user.lng, user.diet, user.allergens, user.default_budget,
          walletBalance, user.is_eval, user.is_guest,
        ],
      );
      return mapUser(rows[0]!);
    } catch (err: any) {
      if (err?.code === '23505') {
        throw new AppError({ status: 409, code: 'EMAIL_EXISTS', message: 'An account with this email already exists.' });
      }
      throw err;
    }
  }

  async findUserByEmail(email: string): Promise<User | null> {
    const { rows } = await this.pool.query('SELECT * FROM users WHERE email = $1', [email.trim().toLowerCase()]);
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async findUserById(id: string): Promise<User | null> {
    const { rows } = await this.pool.query('SELECT * FROM users WHERE id = $1', [id]);
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async updateUserProfile(
    id: string,
    patch: Partial<Pick<User, 'name' | 'address' | 'city' | 'lat' | 'lng' | 'diet' | 'allergens' | 'default_budget'>>,
  ): Promise<User | null> {
    const sets: string[] = [];
    const vals: unknown[] = [];
    for (const col of ALLOWED_PROFILE_COLUMNS) {
      const value = patch[col];
      if (value === undefined) continue;
      vals.push(value);
      sets.push(`${col} = $${vals.length}`);
    }
    if (sets.length === 0) return this.findUserById(id);
    vals.push(id);
    const { rows } = await this.pool.query(
      `UPDATE users SET ${sets.join(', ')} WHERE id = $${vals.length} RETURNING *`,
      vals,
    );
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async getWalletBalance(userId: string): Promise<number> {
    const { rows } = await this.pool.query('SELECT wallet_balance FROM users WHERE id = $1', [userId]);
    if (!rows[0]) {
      throw new AppError({ status: 404, code: 'USER_NOT_FOUND', message: 'User not found.' });
    }
    return rows[0].wallet_balance == null ? DEFAULT_WALLET_BALANCE : Number(rows[0].wallet_balance);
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
    if (amt === 0) return this.getWalletBalance(userId);

    const { rows } = await this.pool.query(
      `UPDATE users
       SET wallet_balance = wallet_balance - $2
       WHERE id = $1 AND wallet_balance >= $2
       RETURNING wallet_balance`,
      [userId, amt],
    );
    if (rows[0]) return Number(rows[0].wallet_balance);

    const exists = await this.pool.query('SELECT 1 FROM users WHERE id = $1', [userId]);
    if (!exists.rows[0]) {
      throw new AppError({ status: 404, code: 'USER_NOT_FOUND', message: 'User not found.' });
    }
    return null;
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
    const { rows } = await this.pool.query(
      `UPDATE users
       SET wallet_balance = wallet_balance + $2
       WHERE id = $1
       RETURNING wallet_balance`,
      [userId, amt],
    );
    if (!rows[0]) {
      throw new AppError({ status: 404, code: 'USER_NOT_FOUND', message: 'User not found.' });
    }
    return Number(rows[0].wallet_balance);
  }

  async saveToken(tokenHash: string, userId: string, expiresAt: Date): Promise<void> {
    await this.pool.query(
      'INSERT INTO auth_tokens (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
      [tokenHash, userId, expiresAt],
    );
  }

  async findUserByTokenHash(tokenHash: string, now: Date): Promise<User | null> {
    const { rows } = await this.pool.query(
      `SELECT u.* FROM auth_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.expires_at > $2`,
      [tokenHash, now],
    );
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async deleteToken(tokenHash: string): Promise<void> {
    await this.pool.query('DELETE FROM auth_tokens WHERE token_hash = $1', [tokenHash]);
  }

  async getCart(userId: string): Promise<CartRecord> {
    const cRes = await this.pool.query('SELECT * FROM carts WHERE user_id = $1', [userId]);
    if (!cRes.rows[0]) return { user_id: userId, restaurant_id: null, items: [], updated_at: new Date() };
    const iRes = await this.pool.query(
      'SELECT dish_id, quantity FROM cart_items WHERE cart_user_id = $1 ORDER BY dish_id ASC',
      [userId],
    );
    return {
      user_id: userId,
      restaurant_id: cRes.rows[0].restaurant_id,
      items: iRes.rows.map((r) => ({ dish_id: r.dish_id, quantity: Number(r.quantity) })),
      updated_at: new Date(cRes.rows[0].updated_at),
    };
  }

  async setCartItem(userId: string, restaurantId: string, dishId: string, quantity: number): Promise<CartRecord> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO carts (user_id, restaurant_id, updated_at) VALUES ($1,$2,NOW())
         ON CONFLICT (user_id) DO NOTHING`,
        [userId, restaurantId],
      );
      const cartRow = await client.query(
        'SELECT restaurant_id FROM carts WHERE user_id = $1 FOR UPDATE',
        [userId],
      );
      const currentRestId: string | null = cartRow.rows[0]?.restaurant_id ?? null;
      if (currentRestId && currentRestId !== restaurantId) {
        const countRes = await client.query(
          'SELECT COUNT(*)::int AS c FROM cart_items WHERE cart_user_id = $1',
          [userId],
        );
        if ((countRes.rows[0]?.c ?? 0) > 0) {
          throw new AppError({
            status: 409,
            code: 'RESTAURANT_MISMATCH',
            message: `Cart already contains items from ${currentRestId}. Clear the cart before ordering from ${restaurantId}.`,
            details: { current_restaurant_id: currentRestId, requested_restaurant_id: restaurantId },
          });
        }
      }
      const updatedCart = await client.query(
        'UPDATE carts SET restaurant_id = $2, updated_at = NOW() WHERE user_id = $1 RETURNING updated_at',
        [userId, restaurantId],
      );
      await client.query(
        `INSERT INTO cart_items (cart_user_id, dish_id, quantity) VALUES ($1,$2,$3)
         ON CONFLICT (cart_user_id, dish_id) DO UPDATE SET quantity = EXCLUDED.quantity`,
        [userId, dishId, quantity],
      );
      const iRes = await client.query(
        'SELECT dish_id, quantity FROM cart_items WHERE cart_user_id = $1 ORDER BY dish_id ASC',
        [userId],
      );
      await client.query('COMMIT');
      return {
        user_id: userId,
        restaurant_id: restaurantId,
        items: iRes.rows.map((r) => ({ dish_id: r.dish_id, quantity: Number(r.quantity) })),
        updated_at: new Date(updatedCart.rows[0]!.updated_at),
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async removeCartItem(userId: string, dishId: string): Promise<CartRecord> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Lock carts row first to match setCartItem/placeOrderAtomic lock order and avoid wiping restaurant_id mid-add
      const cartRow = await client.query(
        'SELECT restaurant_id FROM carts WHERE user_id = $1 FOR UPDATE',
        [userId],
      );
      if (!cartRow.rows[0]) {
        await client.query('COMMIT');
        return { user_id: userId, restaurant_id: null, items: [], updated_at: new Date() };
      }
      await client.query('DELETE FROM cart_items WHERE cart_user_id = $1 AND dish_id = $2', [userId, dishId]);
      const iRes = await client.query(
        'SELECT dish_id, quantity FROM cart_items WHERE cart_user_id = $1 ORDER BY dish_id ASC',
        [userId],
      );
      const nextRestaurantId: string | null = iRes.rows.length === 0 ? null : cartRow.rows[0].restaurant_id;
      const updatedCart = await client.query(
        'UPDATE carts SET restaurant_id = $2, updated_at = NOW() WHERE user_id = $1 RETURNING updated_at',
        [userId, nextRestaurantId],
      );
      await client.query('COMMIT');
      return {
        user_id: userId,
        restaurant_id: nextRestaurantId,
        items: iRes.rows.map((r) => ({ dish_id: r.dish_id, quantity: Number(r.quantity) })),
        updated_at: new Date(updatedCart.rows[0]!.updated_at),
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async clearCart(userId: string): Promise<CartRecord> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const updatedCart = await client.query(
        `INSERT INTO carts (user_id, restaurant_id, updated_at) VALUES ($1,NULL,NOW())
         ON CONFLICT (user_id) DO UPDATE SET restaurant_id = NULL, updated_at = NOW()
         RETURNING updated_at`,
        [userId],
      );
      await client.query('DELETE FROM cart_items WHERE cart_user_id = $1', [userId]);
      await client.query('COMMIT');
      return {
        user_id: userId,
        restaurant_id: null,
        items: [],
        updated_at: new Date(updatedCart.rows[0]!.updated_at),
      };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async saveConfirmation(record: ConfirmationRecord): Promise<ConfirmationRecord> {
    const { rows } = await this.pool.query(
      `INSERT INTO order_confirmations (
         confirmation_id, user_id, cart_hash, address_hash, stage,
         requires_reconfirmation, computed_total, parent_confirmation_id, expires_at, used_at, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
      [
        record.confirmation_id, record.user_id, record.cart_hash, record.address_hash,
        record.stage, record.requires_reconfirmation, record.computed_total,
        record.parent_confirmation_id, record.expires_at, record.used_at, record.created_at,
      ],
    );
    return mapConfirmation(rows[0]!);
  }

  async getConfirmation(confirmationId: string, userId: string): Promise<ConfirmationRecord | null> {
    const { rows } = await this.pool.query(
      'SELECT * FROM order_confirmations WHERE confirmation_id = $1 AND user_id = $2',
      [confirmationId, userId],
    );
    return rows[0] ? mapConfirmation(rows[0]) : null;
  }

  async invalidateConfirmations(userId: string, now: Date): Promise<void> {
    await this.pool.query(
      `UPDATE order_confirmations SET expires_at = $2
       WHERE user_id = $1 AND used_at IS NULL AND expires_at > $3`,
      [userId, new Date(now.getTime() - 1000), now],
    );
  }

  async findOrderByIdempotency(userId: string, key: string): Promise<OrderRecord | null> {
    const { rows } = await this.pool.query(
      'SELECT * FROM orders WHERE user_id = $1 AND idempotency_key = $2',
      [userId, key],
    );
    return rows[0] ? mapOrder(rows[0]) : null;
  }

  async placeOrderAtomic(input: PlaceOrderInput): Promise<{ order: OrderRecord; replayed: boolean }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (input.idempotencyKey) {
        const idemRes = await client.query(
          'SELECT * FROM orders WHERE user_id = $1 AND idempotency_key = $2',
          [input.userId, input.idempotencyKey],
        );
        if (idemRes.rows[0]) {
          await client.query('COMMIT');
          return { order: mapOrder(idemRes.rows[0]), replayed: true };
        }
      }

      const uRes = await client.query('SELECT * FROM users WHERE id = $1 FOR SHARE', [input.userId]);
      if (!uRes.rows[0]) throw new AppError({ status: 401, code: 'UNAUTHORIZED', message: 'User not found.' });
      const user = mapUser(uRes.rows[0]);

      const confRes = await client.query(
        'SELECT * FROM order_confirmations WHERE confirmation_id = $1 AND user_id = $2 FOR UPDATE',
        [input.confirmationId, input.userId],
      );
      if (!confRes.rows[0]) {
        throw new AppError({
          status: 404,
          code: 'CONFIRMATION_NOT_FOUND',
          message: 'Confirmation ID not found for this user. Call preview_order first.',
        });
      }
      const confirmation = mapConfirmation(confRes.rows[0]);

      // Check already-used confirmation before cart state so replays return 409 instead of EMPTY_CART
      if (confirmation.used_at) {
        if (input.idempotencyKey) {
          const idemRes = await client.query(
            'SELECT * FROM orders WHERE user_id = $1 AND idempotency_key = $2',
            [input.userId, input.idempotencyKey],
          );
          if (idemRes.rows[0]) {
            await client.query('COMMIT');
            return { order: mapOrder(idemRes.rows[0]), replayed: true };
          }
        }
        throw new AppError({
          status: 409,
          code: 'CONFIRMATION_ALREADY_USED',
          message: 'Confirmation ID has already been used.',
        });
      }

      const cartRes = await client.query('SELECT * FROM carts WHERE user_id = $1 FOR UPDATE', [input.userId]);
      if (!cartRes.rows[0]?.restaurant_id) {
        throw new AppError({ status: 400, code: 'EMPTY_CART', message: 'Cart is empty.' });
      }
      const itemsRes = await client.query(
        'SELECT dish_id, quantity FROM cart_items WHERE cart_user_id = $1 ORDER BY dish_id ASC',
        [input.userId],
      );
      if (itemsRes.rows.length === 0) {
        throw new AppError({ status: 400, code: 'EMPTY_CART', message: 'Cart is empty.' });
      }
      const cart: CartRecord = {
        user_id: input.userId,
        restaurant_id: cartRes.rows[0].restaurant_id,
        items: itemsRes.rows.map((r) => ({ dish_id: r.dish_id, quantity: Number(r.quantity) })),
        updated_at: new Date(cartRes.rows[0].updated_at),
      };

      const rRes = await client.query('SELECT * FROM restaurants WHERE id = $1 FOR SHARE', [cart.restaurant_id]);
      if (!rRes.rows[0]) throw new AppError({ status: 404, code: 'RESTAURANT_NOT_FOUND', message: 'Restaurant not found.' });
      const restaurant = mapRestaurant(rRes.rows[0]);

      const dIds = cart.items.map((i) => i.dish_id);
      const dRes = await client.query('SELECT * FROM dishes WHERE id = ANY($1::text[])', [dIds]);
      const dishesById = new Map<string, Dish>(dRes.rows.map((d) => [d.id, mapDish(d)]));

      const computed = input.validateSnapshot({ user, cart, restaurant, dishesById, confirmation });

      const markUsed = await client.query(
        `UPDATE order_confirmations
         SET used_at = $2
         WHERE confirmation_id = $1
           AND user_id = $3
           AND used_at IS NULL
           AND expires_at > $2`,
        [confirmation.confirmation_id, input.now, user.id],
      );
      if (markUsed.rowCount !== 1) {
        throw new AppError({
          status: 409,
          code: 'CONFIRMATION_ALREADY_USED',
          message: 'Confirmation ID is no longer active or was already used.',
        });
      }

      // Expire remaining unused previews (including stage-1 parent or sibling previews) for the consumed cart
      await client.query(
        `UPDATE order_confirmations
         SET expires_at = $2
         WHERE user_id = $1
           AND confirmation_id <> $4
           AND used_at IS NULL
           AND expires_at > $3`,
        [user.id, new Date(input.now.getTime() - 1000), input.now, confirmation.confirmation_id],
      );

      const oRes = await client.query(
        `INSERT INTO orders (
           id, user_id, restaurant_id, confirmation_id, idempotency_key, items_json,
           subtotal, gst, delivery_fee, total, delivery_address, eta_minutes, status, placed_at,
           payment_method, payment_intent_id, payment_reference
         ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12,'PLACED',$13,$14,$15,$16) RETURNING *`,
        [
          input.newOrderId, user.id, restaurant.id, confirmation.confirmation_id,
          input.idempotencyKey ?? null, JSON.stringify(computed.items),
          computed.subtotal, computed.gst, computed.delivery_fee, computed.total,
          user.address, computed.eta_minutes, input.now,
          input.paymentMethod ?? null, input.paymentIntentId ?? null, input.paymentReference ?? null,
        ],
      );

      await client.query('DELETE FROM cart_items WHERE cart_user_id = $1', [user.id]);
      await client.query('UPDATE carts SET restaurant_id = NULL, updated_at = NOW() WHERE user_id = $1', [user.id]);
      await client.query('COMMIT');
      return { order: mapOrder(oRes.rows[0]!), replayed: false };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if ((err as { code?: string })?.code === '23505' && input.idempotencyKey) {
        const idemRes = await client.query(
          'SELECT * FROM orders WHERE user_id = $1 AND idempotency_key = $2',
          [input.userId, input.idempotencyKey],
        );
        if (idemRes.rows[0]) {
          return { order: mapOrder(idemRes.rows[0]), replayed: true };
        }
      }
      throw err;
    } finally {
      client.release();
    }
  }

  async listOrdersByUser(userId: string): Promise<OrderRecord[]> {
    const { rows } = await this.pool.query(
      'SELECT * FROM orders WHERE user_id = $1 ORDER BY placed_at DESC',
      [userId],
    );
    return rows.map(mapOrder);
  }

  async getOrderById(orderId: string, userId: string): Promise<OrderRecord | null> {
    const { rows } = await this.pool.query('SELECT * FROM orders WHERE id = $1 AND user_id = $2', [orderId, userId]);
    return rows[0] ? mapOrder(rows[0]) : null;
  }

  async updateOrderStatus(
    orderId: string,
    userId: string,
    status: OrderStatus,
    cancelledAt?: Date,
  ): Promise<OrderRecord | null> {
    if (status === 'CANCELLED') {
      const { rows } = await this.pool.query(
        `UPDATE orders
         SET status = 'CANCELLED', cancelled_at = COALESCE($3, cancelled_at, NOW())
         WHERE id = $1 AND user_id = $2 AND status::text IN ('PLACED', 'ACCEPTED')
         RETURNING *`,
        [orderId, userId, cancelledAt ?? null],
      );
      if (rows[0]) return mapOrder(rows[0]);
      const existing = await this.getOrderById(orderId, userId);
      if (!existing) return null;
      throw new AppError({
        status: 409,
        code: 'ORDER_NOT_CANCELLABLE',
        message: `Order ${orderId} cannot be cancelled in status ${existing.status}.`,
        details: { status: existing.status },
      });
    }

    const { rows } = await this.pool.query(
      `UPDATE orders
       SET status = $3, cancelled_at = COALESCE($4, cancelled_at)
       WHERE id = $1 AND user_id = $2 AND status::text NOT IN ('CANCELLED', 'DELIVERED')
       RETURNING *`,
      [orderId, userId, status, cancelledAt ?? null],
    );
    if (rows[0]) return mapOrder(rows[0]);
    return this.getOrderById(orderId, userId);
  }

  async getPreferences(userId: string): Promise<UserPreference[]> {
    const { rows } = await this.pool.query(
      'SELECT pref_key, pref_value, updated_at FROM user_preferences WHERE user_id = $1 ORDER BY pref_key ASC',
      [userId],
    );
    return rows.map((r) => ({
      key: String(r.pref_key),
      value: String(r.pref_value),
      updated_at: new Date(r.updated_at),
    }));
  }

  async setPreference(userId: string, key: string, value: string, now: Date): Promise<UserPreference> {
    const { rows } = await this.pool.query(
      `INSERT INTO user_preferences (user_id, pref_key, pref_value, updated_at)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (user_id, pref_key) DO UPDATE SET pref_value = EXCLUDED.pref_value, updated_at = EXCLUDED.updated_at
       RETURNING pref_key, pref_value, updated_at`,
      [userId, key, value, now],
    );
    const r = rows[0]!;
    return { key: String(r.pref_key), value: String(r.pref_value), updated_at: new Date(r.updated_at) };
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}