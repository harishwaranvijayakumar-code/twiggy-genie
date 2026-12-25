import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { MAX_QTY_PER_ITEM } from './domain.js';
import type { CommerceService, McpScope } from './service.js';
import { AppError, type User } from './types.js';

const DietEnum = z.enum(['jain', 'veg', 'eggetarian', 'nonveg']);
const CityEnum = z.enum(['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']);
const PaymentMethodEnum = z.enum(['upi', 'card', 'wallet', 'cod']);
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
  spice_override: z.number().optional(),
  modifiers: z.array(z.string()).optional(),
  notes: z.string().optional(),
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
  payment_method: PaymentMethodEnum.nullable().optional(),
  payment_intent_id: z.string().nullable().optional(),
  payment_reference: z.string().nullable().optional(),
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

async function runScopedTool<T extends Record<string, unknown>>(
  scopes: McpScope[],
  requiredScope: McpScope,
  fn: () => Promise<T>,
) {
  try {
    if (!scopes.includes(requiredScope)) {
      throw new AppError({
        status: 403,
        code: 'INSUFFICIENT_SCOPE',
        message: `Token lacks required scope "${requiredScope}".`,
        details: { required_scope: requiredScope, token_scopes: scopes },
      });
    }
    return okResult(await fn());
  } catch (err) {
    return errorResult(err);
  }
}

export function createTwiggyMcpServer(
  service: CommerceService,
  user: User,
  tokenScopes: McpScope[] = ['catalog:read', 'cart:write', 'order:write'],
): McpServer {
  const server = new McpServer({
    name: 'twiggy-genie',
    version: '0.3.0',
  });

  // 1. search_restaurants (catalog:read)
  server.registerTool(
    'search_restaurants',
    {
      title: 'Search Restaurants',
      description:
        'Search Twiggy restaurants filtered by city (defaults to user profile city), cuisine, text query, diet, spice level (0-5), item price, total with GST/delivery, ETA (prep + travel), and rating.',
      inputSchema: {
        city: z.string().optional(),
        cuisine: z.string().optional(),
        query: z.string().optional(),
        diet: DietEnum.optional(),
        jain: z.boolean().optional(),
        min_spice: z.number().int().min(0).max(5).optional(),
        max_spice: z.number().int().min(0).max(5).optional(),
        max_price: z.number().int().positive().optional(),
        max_total: z.number().int().positive().optional(),
        max_eta: z.number().int().positive().optional(),
        min_rating: z.number().min(0).max(5).optional(),
        only_open: z.boolean().optional(),
        sort: z.enum(['rating', 'eta', 'price']).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      outputSchema: {
        city: CityEnum,
        meal_window_ist: z.string(),
        total_matches: z.number(),
        restaurants: z.array(SafeRestaurantSchema),
      },
    },
    async (args) => runScopedTool(tokenScopes, 'catalog:read', () => service.searchRestaurants(user, args)),
  );

  // 2. get_menu (catalog:read)
  server.registerTool(
    'get_menu',
    {
      title: 'Get Restaurant Menu',
      description:
        'Fetch dishes for a restaurant ID (e.g. R001) with per-dish ETA, GST+delivery estimated total, eligibility against user diet/allergens, duplicate-name flags, and Jain advisories.',
      inputSchema: {
        restaurant_id: z.string().regex(/^R\d{3}$/),
        safe_only: z.boolean().optional(),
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
    async ({ restaurant_id, ...opts }) =>
      runScopedTool(tokenScopes, 'catalog:read', () => service.getMenu(user, restaurant_id, opts)),
  );

  // 3. add_to_cart (cart:write)
  server.registerTool(
    'add_to_cart',
    {
      title: 'Add Dish to Cart',
      description:
        'Add a dish (by dish_id) to the cart with optional spice_override (0-5), modifiers, and sanitized cooking notes. Strictly enforces allergen, diet, and closed-restaurant guardrails.',
      inputSchema: {
        dish_id: z.string().regex(/^D\d{4}$/),
        quantity: z.number().int().min(1).max(MAX_QTY_PER_ITEM).default(1),
        spice_override: z.number().int().min(0).max(5).optional(),
        modifiers: z.array(z.string().trim().min(1).max(40)).max(6).optional(),
        notes: z.string().trim().max(200).optional(),
      },
      outputSchema: CartOutputShape,
    },
    async ({ dish_id, quantity, spice_override, modifiers, notes }) =>
      runScopedTool(tokenScopes, 'cart:write', () =>
        service.addToCart(user, dish_id, quantity, { spice_override, modifiers, notes }),
      ),
  );

  // 4. view_cart (catalog:read)
  server.registerTool(
    'view_cart',
    {
      title: 'View Cart',
      description:
        'Return the authenticated user cart with itemized totals, customizations, ETA, warnings, delivery address, and live policy checks.',
      inputSchema: {},
      outputSchema: CartOutputShape,
    },
    async () => runScopedTool(tokenScopes, 'catalog:read', () => service.viewCart(user)),
  );

  // 5. preview_order (order:write)
  server.registerTool(
    'preview_order',
    {
      title: 'Preview Order & Mint Confirmation ID',
      description:
        'Validate cart safety and mint a short-TTL single-use confirmation_id required by place_order.',
      inputSchema: {
        confirm_high_value: z.boolean().optional(),
        previous_confirmation_id: z.string().optional(),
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
    async (args) => runScopedTool(tokenScopes, 'order:write', () => service.previewOrder(user, args)),
  );

  // 6. place_order (order:write)
  server.registerTool(
    'place_order',
    {
      title: 'Place Order',
      description:
        'Atomically place the order using an unexpired, single-use confirmation_id from preview_order.',
      inputSchema: {
        confirmation_id: z.string().min(1),
        idempotency_key: z.string().max(120).optional(),
      },
      outputSchema: {
        ...OrderOutputShape,
        replayed: z.boolean(),
      },
    },
    async ({ confirmation_id, idempotency_key }) =>
      runScopedTool(tokenScopes, 'order:write', () => service.placeOrder(user, confirmation_id, idempotency_key)),
  );

  // 7. reorder_order (cart:write)
  server.registerTool(
    'reorder_order',
    {
      title: 'Reorder Past Order',
      description:
        'Re-populate the cart from a past order ID while re-checking live allergen, diet, and open-hours guardrails.',
      inputSchema: {
        order_id: z.string().min(1),
        replace_cart: z.boolean().optional(),
        skip_unavailable: z.boolean().optional(),
      },
      outputSchema: {
        reordered_from: z.string(),
        added: z.array(z.object({ dish_id: z.string(), quantity: z.number() })),
        skipped: z.array(z.object({ dish_id: z.string(), reason: z.string() })),
        cart: z.object(CartOutputShape),
      },
    },
    async ({ order_id, replace_cart, skip_unavailable }) =>
      runScopedTool(tokenScopes, 'cart:write', () =>
        service.reorder(user, order_id, { replace_cart, skip_unavailable }),
      ),
  );

  // 8. track_order (catalog:read)
  server.registerTool(
    'track_order',
    {
      title: 'Track Order',
      description: 'Return live status for an order belonging to the authenticated user.',
      inputSchema: { order_id: z.string().min(1) },
      outputSchema: OrderOutputShape,
    },
    async ({ order_id }) => runScopedTool(tokenScopes, 'catalog:read', () => service.trackOrder(user, order_id)),
  );

  // 9. cancel_order (order:write)
  server.registerTool(
    'cancel_order',
    {
      title: 'Cancel Order',
      description: 'Cancel an order belonging to the authenticated user while PLACED or ACCEPTED.',
      inputSchema: { order_id: z.string().min(1) },
      outputSchema: OrderOutputShape,
    },
    async ({ order_id }) => runScopedTool(tokenScopes, 'order:write', () => service.cancelOrder(user, order_id)),
  );

  // 10. get_profile (catalog:read)
  server.registerTool(
    'get_profile',
    {
      title: 'Get User Profile',
      description: 'Read the authenticated user diet, allergen restrictions, city, delivery address, default budget, and wallet balance.',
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
        wallet_balance: z.number(),
        is_eval: z.boolean(),
        is_guest: z.boolean(),
        created_at: z.string(),
      },
    },
    async () =>
      runScopedTool(tokenScopes, 'catalog:read', async () => {
        const p = service.getProfile(user);
        return { ...p, created_at: p.created_at.toISOString() };
      }),
  );

  // 11. update_cart_item (cart:write)
  server.registerTool(
    'update_cart_item',
    {
      title: 'Update Cart Item Quantity',
      description: 'Set exact quantity and optional customizations for a dish already in the cart.',
      inputSchema: {
        dish_id: z.string().regex(/^D\d{4}$/),
        quantity: z.number().int().min(0).max(MAX_QTY_PER_ITEM),
        spice_override: z.number().int().min(0).max(5).optional(),
        modifiers: z.array(z.string().trim().min(1).max(40)).max(6).optional(),
        notes: z.string().trim().max(200).optional(),
      },
      outputSchema: CartOutputShape,
    },
    async ({ dish_id, quantity, spice_override, modifiers, notes }) =>
      runScopedTool(tokenScopes, 'cart:write', () =>
        service.updateCartItem(user, dish_id, quantity, { spice_override, modifiers, notes }),
      ),
  );

  // 12. remove_from_cart (cart:write)
  server.registerTool(
    'remove_from_cart',
    {
      title: 'Remove Dish from Cart',
      description: 'Remove a specific dish_id from the cart.',
      inputSchema: { dish_id: z.string().regex(/^D\d{4}$/) },
      outputSchema: CartOutputShape,
    },
    async ({ dish_id }) => runScopedTool(tokenScopes, 'cart:write', () => service.removeCartItem(user, dish_id)),
  );

  // 13. clear_cart (cart:write)
  server.registerTool(
    'clear_cart',
    {
      title: 'Clear Cart',
      description: 'Empty the authenticated user cart.',
      inputSchema: {},
      outputSchema: CartOutputShape,
    },
    async () => runScopedTool(tokenScopes, 'cart:write', () => service.clearCart(user)),
  );

  // 14. create_standing_order (cart:write)
  server.registerTool(
    'create_standing_order',
    {
      title: 'Create Standing Order',
      description:
        'Save a recurring meal intent (e.g., every Friday at 13:00 under ₹400). Never auto-places orders—runs dry-run previews for human approval.',
      inputSchema: {
        label: z.string().trim().min(2).max(80),
        day_of_week: z.enum(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'DAILY']).default('FRI'),
        time_ist: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24h HH:MM format (e.g. 13:00)'),
        cuisine: z.string().trim().max(40).optional(),
        max_total: z.number().int().min(50).max(5000).default(400),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta: z.number().int().min(10).max(120).optional(),
      },
    },
    async (args) =>
      runScopedTool(tokenScopes, 'cart:write', async () => {
        const schedule = await service.createStandingOrder(user, args);
        return { ...schedule };
      }),
  );

  // 15. list_standing_orders (catalog:read)
  server.registerTool(
    'list_standing_orders',
    {
      title: 'List Standing Orders',
      description: 'List all saved recurring meal schedules for the authenticated user.',
      inputSchema: {},
    },
    async () =>
      runScopedTool(tokenScopes, 'catalog:read', async () => ({
        schedules: await service.listStandingOrders(user),
      })),
  );

  // 16. run_standing_order_dry_run (catalog:read)
  server.registerTool(
    'run_standing_order_dry_run',
    {
      title: 'Dry-Run Standing Order',
      description:
        'Evaluate a saved standing order against live menus and diet/allergen guardrails without placing an order. Returns AWAITING_APPROVAL proposal.',
      inputSchema: {
        schedule_id: z.string().min(1),
      },
    },
    async ({ schedule_id }) =>
      runScopedTool(tokenScopes, 'catalog:read', async () => {
        const result = await service.dryRunStandingOrder(user, schedule_id);
        return { ...result };
      }),
  );

  return server;
}

export async function handleMcpPost(req: Request, res: Response, service: CommerceService) {
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');

  const scopes: McpScope[] = req.tokenScopes ?? ['catalog:read', 'cart:write', 'order:write'];
  const server = createTwiggyMcpServer(service, req.user!, scopes);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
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