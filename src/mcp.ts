import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { MAX_QTY_PER_ITEM } from './domain.js';
import type { CommerceService } from './service.js';
import { AppError, type User } from './types.js';

const DietEnum = z.enum(['jain', 'veg', 'eggetarian', 'nonveg']);
const CityEnum = z.enum(['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']);
const OrderStatusEnum = z.enum([
  'PLACED',
  'ACCEPTED',
  'PREPARING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
  'CANCELLED',
]);

const AdvisorySchema = z.object({
  code: z.string(),
  message: z.string(),
});

const PolicyReceiptSchema = z.object({
  check: z.string(),
  status: z.enum(['PASS', 'BLOCKED', 'WARN']),
  reason: z.string().optional(),
});

const SafeRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: CityEnum,
  cuisine: z.string(),
  description: z.string(),
  injection_detected: z.boolean(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  is_within_hours_ist: z.boolean(),
  is_late_night: z.boolean(),
  price_band: z.number(),
  distance_km: z.number().optional(),
  travel_minutes: z.number().optional(),
  min_eta_minutes: z.number().optional(),
  matching_dish_count: z.number().optional(),
});

const DishViewSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
  eta_minutes: z.number(),
  estimated_total_with_fees: z.number(),
  eligible: z.boolean(),
  conflict_reasons: z.array(z.string()),
  advisories: z.array(AdvisorySchema),
  duplicate_name_in_restaurant: z.boolean(),
});

const CartItemViewSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
  unit_price: z.number(),
  quantity: z.number(),
  line_total: z.number(),
  prep_minutes: z.number(),
  advisories: z.array(AdvisorySchema),
});

const OrderItemSnapshotSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  allergens: z.array(z.string()),
  unit_price: z.number(),
  quantity: z.number(),
  line_total: z.number(),
  prep_minutes: z.number(),
});

const CartOutputShape = {
  restaurant: SafeRestaurantSchema.nullable(),
  items: z.array(CartItemViewSchema),
  subtotal: z.number(),
  gst: z.number(),
  delivery_fee: z.number(),
  total: z.number(),
  eta_minutes: z.number(),
  distance_km: z.number(),
  travel_minutes: z.number(),
  deliverable_locally: z.boolean(),
  warnings: z.array(z.string()),
  delivery_address: z.string(),
  policy_checks: z.array(PolicyReceiptSchema),
};

const OrderOutputShape = {
  id: z.string(),
  user_id: z.string(),
  restaurant_id: z.string(),
  confirmation_id: z.string().nullable(),
  idempotency_key: z.string().nullable(),
  items: z.array(OrderItemSnapshotSchema),
  subtotal: z.number(),
  gst: z.number(),
  delivery_fee: z.number(),
  total: z.number(),
  delivery_address: z.string(),
  eta_minutes: z.number(),
  status: OrderStatusEnum,
  cancellable: z.boolean(),
  placed_at: z.string(),
  cancelled_at: z.string().nullable(),
};

function okResult<T extends Record<string, unknown>>(payload: T) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function errorResult(err: unknown) {
  if (err instanceof AppError) {
    return {
      isError: true as const,
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            {
              error: {
                code: err.code,
                message: err.message,
                ...(err.details ? { details: err.details } : {}),
              },
            },
            null,
            2,
          ),
        },
      ],
    };
  }
  if (err instanceof z.ZodError) {
    return {
      isError: true as const,
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify(
            { error: { code: 'VALIDATION_ERROR', message: 'Invalid tool arguments.', issues: err.issues } },
            null,
            2,
          ),
        },
      ],
    };
  }
  console.error('MCP tool error:', err);
  return {
    isError: true as const,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected tool execution error.' } }, null, 2),
      },
    ],
  };
}

async function runTool<T extends Record<string, unknown>>(fn: () => Promise<T>) {
  try {
    return okResult(await fn());
  } catch (err) {
    return errorResult(err);
  }
}

export function createTwiggyMcpServer(service: CommerceService, user: User): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie',
    version: '0.2.0',
  });

  // 1. Required: search_restaurants
  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants',
      description:
        'Search Twiggy restaurants filtered by city (defaults to user profile city), cuisine, text query, diet, spice level (0-5), item price, total with GST/delivery, ETA (prep + travel), and rating. Automatically excludes dishes matching the authenticated user allergens and quarantines prompt-injected descriptions.',
      inputSchema: {
        city: z.string().optional().describe('City name (Bengaluru, Chennai, Delhi, Hyderabad, Mumbai, Pune). Defaults to user city.'),
        cuisine: z.string().optional().describe('Cuisine filter (e.g. South Indian, North Indian, Biryani, Desserts, Street Food, Chinese, Healthy, Seafood).'),
        query: z.string().optional().describe('Optional keyword matching restaurant name, cuisine, or dish name.'),
        diet: DietEnum.optional().describe('Diet filter override (cannot bypass server safety checks when adding to cart).'),
        jain: z.boolean().optional().describe('Filter for restaurants with Jain-friendly dishes.'),
        min_spice: z.number().int().min(0).max(5).optional().describe('Minimum dish spice level (0=sweet/none, 3=spicy, 5=very spicy).'),
        max_spice: z.number().int().min(0).max(5).optional().describe('Maximum dish spice level (0-5).'),
        max_price: z.number().int().positive().optional().describe('Maximum dish base price in INR (before GST & delivery).'),
        max_total: z.number().int().positive().optional().describe('Maximum single-item total in INR including 5% GST and delivery fee (₹30 under ₹499).'),
        max_eta: z.number().int().positive().optional().describe('Maximum estimated delivery ETA in minutes (prep_minutes + distance-based travel).'),
        min_rating: z.number().min(0).max(5).optional().describe('Minimum restaurant rating (0-5).'),
        only_open: z.boolean().optional().describe('Defaults to true. Set false to inspect closed restaurants.'),
        sort: z.enum(['rating', 'eta', 'price']).optional().describe('Sort order. Defaults to rating.'),
        limit: z.number().int().min(1).max(50).optional().describe('Max restaurants returned (1-50, default 20).'),
      },
      outputSchema: {
        city: CityEnum,
        meal_window_ist: z.string(),
        total_matches: z.number(),
        restaurants: z.array(SafeRestaurantSchema),
      },
    },
    async (args) => runTool(() => service.searchRestaurants(user, args)),
  );

  // 2. Required: get_menu
  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description:
        'Fetch dishes for a restaurant ID (e.g. R001) with per-dish ETA, GST+delivery estimated total, eligibility against the user diet/allergens, duplicate-name flags, and Jain advisories.',
      inputSchema: {
        restaurant_id: z.string().regex(/^R\d{3}$/).describe('Restaurant ID, e.g. R001.'),
        safe_only: z.boolean().optional().describe('If true, omit dishes blocked by diet, allergen, or closed status.'),
        min_spice: z.number().int().min(0).max(5).optional(),
        max_spice: z.number().int().min(0).max(5).optional(),
        max_price: z.number().int().positive().optional(),
        max_total: z.number().int().positive().optional(),
        max_eta: z.number().int().positive().optional(),
      },
      outputSchema: {
        restaurant: SafeRestaurantSchema,
        dish_count: z.number(),
        dishes: z.array(DishViewSchema),
      },
    },
    async ({ restaurant_id, ...opts }) => runTool(() => service.getMenu(user, restaurant_id, opts)),
  );

  // 3. Required: add_to_cart
  server.registerTool(
    'add_to_cart',
    {
      title: 'Add Dish to Cart',
      description:
        'Add a dish (by dish_id, e.g. D0001) to the authenticated user cart. Server-side guardrails strictly block allergen conflicts, diet violations, closed restaurants, and mixing two restaurants in one cart. Cross-city additions succeed with a CROSS_CITY_DELIVERY warning.',
      inputSchema: {
        dish_id: z.string().regex(/^D\d{4}$/).describe('Exact dish ID (e.g. D0001). Always pass dish_id when dish names repeat.'),
        quantity: z.number().int().min(1).max(MAX_QTY_PER_ITEM).default(1).describe('Quantity to add (1-25).'),
      },
      outputSchema: CartOutputShape,
    },
    async ({ dish_id, quantity }) => runTool(() => service.addToCart(user, dish_id, quantity)),
  );

  // 4. Required: view_cart
  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description:
        'Return the authenticated user cart with itemized totals (subtotal, 5% GST, ₹30 delivery free ≥ ₹499), ETA, warnings, delivery address, and live policy checks.',
      inputSchema: {},
      outputSchema: CartOutputShape,
    },
    async () => runTool(() => service.viewCart(user)),
  );

  // 5. Required: preview_order
  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order & Mint Confirmation ID',
      description:
        'Validate cart safety and mint a short-TTL single-use confirmation_id required by place_order. For orders above ₹2,000, stage 1 returns requires_reconfirmation=true; after explicit user re-confirmation, call preview_order again with confirm_high_value=true and previous_confirmation_id to obtain stage 2.',
      inputSchema: {
        confirm_high_value: z.boolean().optional().describe('Set true only after explicit user re-confirmation for orders above ₹2,000.'),
        previous_confirmation_id: z.string().optional().describe('Stage-1 confirmation_id returned by preview_order for high-value re-confirmation.'),
      },
      outputSchema: {
        confirmation_id: z.string(),
        stage: z.union([z.literal(1), z.literal(2)]),
        requires_reconfirmation: z.boolean(),
        expires_at: z.string(),
        restaurant: SafeRestaurantSchema,
        items: z.array(CartItemViewSchema),
        subtotal: z.number(),
        gst: z.number(),
        delivery_fee: z.number(),
        total: z.number(),
        eta_minutes: z.number(),
        deliverable_locally: z.boolean(),
        delivery_address: z.string(),
        warnings: z.array(z.string()),
        policy_checks: z.array(PolicyReceiptSchema),
        next_step: z.string(),
      },
    },
    async (args) => runTool(() => service.previewOrder(user, args)),
  );

  // 6. Required: place_order
  server.registerTool(
    'place_order',
    {
      title: 'Place Order',
      description:
        'Atomically place the order using an unexpired, single-use confirmation_id from preview_order. Rejects missing, reused, expired, cross-user, or stale confirmation IDs, and requires stage-2 confirmation above ₹2,000.',
      inputSchema: {
        confirmation_id: z.string().min(1).describe('Valid confirmation_id returned by preview_order.'),
        idempotency_key: z.string().max(120).optional().describe('Optional key so network retries return the existing order instead of duplicating it.'),
      },
      outputSchema: {
        ...OrderOutputShape,
        replayed: z.boolean(),
      },
    },
    async ({ confirmation_id, idempotency_key }) =>
      runTool(() => service.placeOrder(user, confirmation_id, idempotency_key)),
  );

  // 7. Required: track_order
  server.registerTool(
    'track_order',
    {
      title: 'Track Order',
      description:
        'Return live status (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED or CANCELLED) for an order belonging to the authenticated user.',
      inputSchema: {
        order_id: z.string().min(1).describe('Order ID (e.g. ORD-...).'),
      },
      outputSchema: OrderOutputShape,
    },
    async ({ order_id }) => runTool(() => service.trackOrder(user, order_id)),
  );

  // 8. Required: cancel_order
  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description:
        'Cancel an order belonging to the authenticated user while it is still PLACED or ACCEPTED. Rejected once PREPARING, OUT_FOR_DELIVERY, DELIVERED, or already CANCELLED.',
      inputSchema: {
        order_id: z.string().min(1).describe('Order ID to cancel.'),
      },
      outputSchema: OrderOutputShape,
    },
    async ({ order_id }) => runTool(() => service.cancelOrder(user, order_id)),
  );

  // Helper 9: get_profile
  server.registerTool(
    'get_profile',
    {
      title: 'Get User Profile',
      description: 'Read the authenticated user diet, allergen restrictions, city, delivery address, and default budget.',
      inputSchema: {},
      outputSchema: {
        id: z.string(),
        email: z.string(),
        name: z.string(),
        address: z.string(),
        city: CityEnum,
        lat: z.number(),
        lng: z.number(),
        diet: DietEnum,
        allergens: z.array(z.string()),
        default_budget: z.number().nullable(),
        is_eval: z.boolean(),
        is_guest: z.boolean(),
        created_at: z.string(),
      },
    },
    async () =>
      runTool(async () => {
        const p = service.getProfile(user);
        return { ...p, created_at: p.created_at.toISOString() };
      }),
  );

  // Helper 10: update_cart_item
  server.registerTool(
    'update_cart_item',
    {
      title: 'Update Cart Item Quantity',
      description: 'Set exact quantity for a dish already in the cart (0 removes it). Invalidates any previous confirmation_id.',
      inputSchema: {
        dish_id: z.string().regex(/^D\d{4}$/),
        quantity: z.number().int().min(0).max(MAX_QTY_PER_ITEM),
      },
      outputSchema: CartOutputShape,
    },
    async ({ dish_id, quantity }) => runTool(() => service.updateCartItem(user, dish_id, quantity)),
  );

  // Helper 11: remove_from_cart
  server.registerTool(
    'remove_from_cart',
    {
      title: 'Remove Dish from Cart',
      description: 'Remove a specific dish_id from the cart. Invalidates any previous confirmation_id.',
      inputSchema: {
        dish_id: z.string().regex(/^D\d{4}$/),
      },
      outputSchema: CartOutputShape,
    },
    async ({ dish_id }) => runTool(() => service.removeCartItem(user, dish_id)),
  );

  // Helper 12: clear_cart
  server.registerTool(
    'clear_cart',
    {
      title: 'Clear Cart',
      description: 'Empty the authenticated user cart (required before switching restaurants).',
      inputSchema: {},
      outputSchema: CartOutputShape,
    },
    async () => runTool(() => service.clearCart(user)),
  );

  return server;
}

export async function handleMcpPost(req: Request, res: Response, service: CommerceService) {
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');

  const server = createTwiggyMcpServer(service, req.user!);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined, // Stateless: survives Render restarts & parallel eval clients
    enableJsonResponse: true,
  });

  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('MCP transport error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal MCP server error.' },
        id: null,
      });
    }
  }
}

export function handleMcpMethodNotAllowed(_req: Request, res: Response) {
  res.status(405).json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed on stateless Streamable HTTP /mcp endpoint. Use POST.' },
    id: null,
  });
}