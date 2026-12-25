export const DEFAULT_WALLET_BALANCE = 2500;

export type Diet = 'jain' | 'veg' | 'eggetarian' | 'nonveg';
export type VegType = 'veg' | 'egg' | 'nonveg';
export type City = 'Bengaluru' | 'Chennai' | 'Delhi' | 'Hyderabad' | 'Mumbai' | 'Pune';
export type PaymentMethod = 'upi' | 'card' | 'wallet' | 'cod';
export type OrderStatus =
  | 'PLACED'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED';

export interface Restaurant {
  id: string;
  name: string;
  city: City;
  cuisine: string;
  description: string; // Raw DB field (never forwarded verbatim to LLM tools)
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface SafeRestaurantView {
  id: string;
  name: string;
  city: City;
  cuisine: string;
  description: string; // Safe template only
  injection_detected: boolean;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  is_within_hours_ist: boolean;
  is_late_night: boolean;
  price_band: number;
  distance_km?: number;
  travel_minutes?: number;
  min_eta_minutes?: number;
  matching_dish_count?: number;
}

export interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  spice_level: number; // 0..5 (dataset includes 430 rows with 0)
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

export interface Advisory {
  code: string;
  message: string;
}

export interface DishView extends Dish {
  eta_minutes: number;
  estimated_total_with_fees: number;
  eligible: boolean;
  conflict_reasons: string[];
  advisories: Advisory[];
  duplicate_name_in_restaurant: boolean;
}

export interface User {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  address: string;
  city: City;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number | null;
  wallet_balance: number;
  is_eval: boolean;
  is_guest: boolean;
  created_at: Date;
}

export type PublicUser = Omit<User, 'password_hash'>;

export interface CartItemRow {
  dish_id: string;
  quantity: number;
}

export interface CartRecord {
  user_id: string;
  restaurant_id: string | null;
  items: CartItemRow[];
  updated_at: Date;
}

export interface ConfirmationRecord {
  confirmation_id: string;
  user_id: string;
  cart_hash: string;
  address_hash: string;
  stage: 1 | 2;
  requires_reconfirmation: boolean;
  computed_total: number;
  parent_confirmation_id: string | null;
  expires_at: Date;
  used_at: Date | null;
  created_at: Date;
}

export interface OrderItemSnapshot {
  dish_id: string;
  name: string;
  veg_type: VegType;
  jain_friendly: boolean;
  allergens: string[];
  unit_price: number;
  quantity: number;
  line_total: number;
  prep_minutes: number;
}

export interface OrderRecord {
  id: string;
  user_id: string;
  restaurant_id: string;
  confirmation_id: string | null;
  idempotency_key: string | null;
  payment_method?: PaymentMethod | null;
  payment_intent_id?: string | null;
  payment_reference?: string | null;
  items: OrderItemSnapshot[];
  subtotal: number;
  gst: number;
  delivery_fee: number;
  total: number;
  delivery_address: string;
  eta_minutes: number;
  status: OrderStatus;
  placed_at: Date;
  cancelled_at: Date | null;
}

export interface AppErrorOptions {
  status: number;
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(opts: AppErrorOptions) {
    super(opts.message);
    this.name = 'AppError';
    this.status = opts.status;
    this.code = opts.code;
    this.details = opts.details;
  }
}

export interface PolicyReceipt {
  check: string;
  status: 'PASS' | 'BLOCKED' | 'WARN';
  reason?: string;
}

export interface PlaceOrderInput {
  userId: string;
  confirmationId: string;
  idempotencyKey?: string;
  paymentMethod?: PaymentMethod | null;
  paymentIntentId?: string | null;
  paymentReference?: string | null;
  newOrderId: string;
  now: Date;
  validateSnapshot: (ctx: {
    user: User;
    cart: CartRecord;
    restaurant: Restaurant;
    dishesById: Map<string, Dish>;
    confirmation: ConfirmationRecord;
  }) => {
    items: OrderItemSnapshot[];
    subtotal: number;
    gst: number;
    delivery_fee: number;
    total: number;
    eta_minutes: number;
  };
}

export interface UserPreference {
  key: string;
  value: string;
  updated_at: Date;
}

export interface CommerceStore {
  ping(): Promise<boolean>;
  seedCatalog(restaurants: Restaurant[], dishes: Dish[]): Promise<void>;
  getCatalogCounts(): Promise<{ restaurants: number; dishes: number }>;
  listRestaurants(): Promise<Restaurant[]>;
  getRestaurant(id: string): Promise<Restaurant | null>;
  listDishesByRestaurant(restaurantId: string): Promise<Dish[]>;
  listAllDishes(): Promise<Dish[]>;
  getDish(id: string): Promise<Dish | null>;
  getDishesByIds(ids: string[]): Promise<Dish[]>;

  createUser(user: User): Promise<User>;
  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  updateUserProfile(
    id: string,
    patch: Partial<Pick<User, 'name' | 'address' | 'city' | 'lat' | 'lng' | 'diet' | 'allergens' | 'default_budget'>>,
  ): Promise<User | null>;

  getWalletBalance(userId: string): Promise<number>;
  debitWallet(userId: string, amount: number): Promise<number | null>;
  creditWallet(userId: string, amount: number): Promise<number>;

  saveToken(tokenHash: string, userId: string, expiresAt: Date): Promise<void>;
  findUserByTokenHash(tokenHash: string, now: Date): Promise<User | null>;
  deleteToken(tokenHash: string): Promise<void>;

  getCart(userId: string): Promise<CartRecord>;
  setCartItem(userId: string, restaurantId: string, dishId: string, quantity: number): Promise<CartRecord>;
  removeCartItem(userId: string, dishId: string): Promise<CartRecord>;
  clearCart(userId: string): Promise<CartRecord>;

  saveConfirmation(record: ConfirmationRecord): Promise<ConfirmationRecord>;
  getConfirmation(confirmationId: string, userId: string): Promise<ConfirmationRecord | null>;
  invalidateConfirmations(userId: string, now: Date): Promise<void>;

  findOrderByIdempotency(userId: string, key: string): Promise<OrderRecord | null>;
  placeOrderAtomic(input: PlaceOrderInput): Promise<{ order: OrderRecord; replayed: boolean }>;
  listOrdersByUser(userId: string): Promise<OrderRecord[]>;
  getOrderById(orderId: string, userId: string): Promise<OrderRecord | null>;
  updateOrderStatus(orderId: string, userId: string, status: OrderStatus, cancelledAt?: Date): Promise<OrderRecord | null>;
  getPreferences(userId: string): Promise<UserPreference[]>;
  setPreference(userId: string, key: string, value: string, now: Date): Promise<UserPreference>;
  close(): Promise<void>;
}