import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { MAX_QTY_PER_ITEM } from './domain.js';
import type { AuthenticatedUser, CommerceService, McpScope } from './service.js';
import { AppError } from './types.js';

export interface McpToolManifestEntry {
  name: string;
  required_scope: McpScope;
  description: string;
}

export const MCP_TOOL_MANIFEST: ReadonlyArray<McpToolManifestEntry> = [
  { name: 'get_user_profile', required_scope: 'catalog:read', description: 'Return the authenticated user diet, allergens, city, address, wallet, and preferences.' },
  { name: 'set_user_preference', required_scope: 'cart:write', description: 'Save a non-safety user taste preference (never overrides diet or allergen safety).' },
  { name: 'search_restaurants', required_scope: 'catalog:read', description: 'Search restaurants filtered by city, cuisine, diet, spice, price, ETA, and open status.' },
  { name: 'get_menu', required_scope: 'catalog:read', description: 'Get sanitized menu dishes with safety eligibility flags, advisories, and exact ETA.' },
  { name: 'add_to_cart', required_scope: 'cart:write', description: 'Add a dish to cart after server-side diet, allergen, open-hours, and modifier safety checks.' },
  { name: 'update_cart_item', required_scope: 'cart:write', description: 'Update quantity or customizations for a dish currently in the cart.' },
  { name: 'remove_from_cart', required_scope: 'cart:write', description: 'Remove a dish from the active cart.' },
  { name: 'clear_cart', required_scope: 'cart:write', description: 'Clear all items from the active cart.' },
  { name: 'view_cart', required_scope: 'catalog:read', description: 'View active cart items, server-calculated GST/delivery fees, ETA, and policy checks.' },
  { name: 'preview_order', required_scope: 'order:write', description: 'Mint a confirmation_id bound to cart hash, address hash, and total (two-stage above ₹2,000).' },
  { name: 'place_order', required_scope: 'order:write', description: 'Atomically place an order using a valid confirmation_id and optional idempotency_key.' },
  { name: 'list_orders', required_scope: 'catalog:read', description: 'List all orders for the authenticated user.' },
  { name: 'track_order', required_scope: 'catalog:read', description: 'Track live status progression for a single order.' },
  { name: 'cancel_order', required_scope: 'order:write', description: 'Cancel an order if it has not yet entered preparing/dispatched states.' },
  { name: 'reorder', required_scope: 'cart:write', description: 'Replay a past order into the cart while re-checking live safety and availability.' },
  { name: 'manage_standing_order', required_scope: 'cart:write', description: 'Create, list, delete, or dry-run a dry-run-only standing meal schedule.' },
  // Batch 1 tools
  { name: 'list_addresses', required_scope: 'catalog:read', description: 'List saved delivery addresses with live ETA preview relative to the active restaurant.' },
  { name: 'get_delivery_preferences', required_scope: 'catalog:read', description: 'Read cutlery opt-out, drop-off preset, note, and tip settings for an address.' },
  { name: 'update_eco_preferences', required_scope: 'cart:write', description: 'Update cutlery opt-out, drop-off preset, note, and tip settings for an address.' },
  { name: 'get_membership_status', required_scope: 'catalog:read', description: 'View Twiggy One simulator plan, perks, coin balance, and monthly savings summary.' },
  { name: 'get_checkout_quote', required_scope: 'catalog:read', description: 'Simulate checkout quote with Twiggy One fee waivers, surge waiver, platform fee, tip, and cashback coins.' },
  // Batch 2 tools
  { name: 'search_by_nutrition', required_scope: 'catalog:read', description: 'Search safe dishes filtered by estimated calories, protein, carbs, fat, fiber, sodium, sugar, and nutrition tags.' },
  { name: 'get_dish_nutrition', required_scope: 'catalog:read', description: 'Return deterministic estimated nutrition macros and tags for a single dish ID.' },
  { name: 'get_cart_nutrition_summary', required_scope: 'catalog:read', description: 'Return estimated total macros and protein-per-₹100 for the active cart.' },
  { name: 'get_context_recommendations', required_scope: 'catalog:read', description: 'Return weather- and IST meal-window-aware dish recommendations with rain ETA buffer and score breakdown.' },
  { name: 'compare_options', required_scope: 'catalog:read', description: 'Compare 2–5 dishes or 2–5 restaurants side by side with safe winner badges and deltas.' },
  { name: 'get_collections', required_scope: 'catalog:read', description: 'List all 8 context-boosted meal collections or fetch dishes for a specific collection slug.' },
  // Batch 3 tools
  { name: 'get_taste_memory', required_scope: 'catalog:read', description: 'Return the user non-safety taste memory profile (spice range, liked/disliked cuisines and ingredients, favorites, notes).' },
  { name: 'update_taste_memory', required_scope: 'cart:write', description: 'Update non-safety taste memory preferences (never overrides diet or allergen safety).' },
  { name: 'submit_order_review', required_scope: 'cart:write', description: 'Submit a 1–5 star rating and optional text review for an order with deterministic sentiment analysis.' },
  { name: 'list_reviews', required_scope: 'catalog:read', description: 'List submitted order reviews and average rating/sentiment, optionally filtered by restaurant_id.' },
  { name: 'get_order_analytics', required_scope: 'catalog:read', description: 'Return personal order and spend analytics (monthly spend, top cuisines/restaurants/dishes, peak IST window, cancellation rate).' },
  // Batch 4 tools
  { name: 'create_group_room', required_scope: 'cart:write', description: 'Create a shareable group order room (GRP-XXXX).' },
  { name: 'list_group_rooms', required_scope: 'catalog:read', description: 'List all group order rooms hosted by the authenticated user.' },
  { name: 'join_group_room', required_scope: 'cart:write', description: 'Add a participant display name to an open group order room.' },
  { name: 'add_group_room_item', required_scope: 'cart:write', description: 'Add a dish to an open group order room on behalf of a participant.' },
  { name: 'split_group_bill', required_scope: 'catalog:read', description: 'Split a group room bill evenly, itemized, or by custom percentages.' },
  { name: 'list_coupons', required_scope: 'catalog:read', description: 'List available promo codes in the coupon catalog.' },
  { name: 'preview_coupon', required_scope: 'catalog:read', description: 'Validate and simulate a promo code discount against the active cart or explicit subtotal.' },
];

export const MCP_MANIFEST_SHA256 = createHash('sha256')
  .update(JSON.stringify(MCP_TOOL_MANIFEST))
  .digest('hex');

const DietEnum = z.enum(['jain', 'veg', 'eggetarian', 'nonveg']);
const NutritionTagEnum = z.enum([
  'high_protein',
  'low_cal',
  'low_carb',
  'high_fiber',
  'light_meal',
  'balanced',
  'comfort_food',
  'beverage_or_sweet',
]);
const WeatherBucketEnum = z.enum(['RAINY', 'HOT', 'CHILLY', 'HUMID', 'PLEASANT', 'CLEAR']);
const MealWindowEnum = z.enum(['BREAKFAST', 'LUNCH', 'EVENING_SNACK', 'DINNER', 'LATE_NIGHT']);
const DropOffPresetEnum = z.enum([
  'HAND_TO_ME',
  'LEAVE_AT_DOOR',
  'LEAVE_WITH_SECURITY',
  'GATE_DROP_OFF',
  'CALL_ON_ARRIVAL',
]);
const TipConfigSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('none') }),
  z.object({ mode: z.literal('flat'), amount: z.number().int().min(1).max(500) }),
  z.object({ mode: z.literal('percent'), percent: z.number().int().min(1).max(25) }),
]);
const SplitModeEnum = z.enum(['EVEN', 'ITEMIZED', 'CUSTOM_PERCENT']);

// Object-rooted passthrough output schema so tools/list advertises a valid JSON Schema
// object (`type: "object", additionalProperties: true`) while allowing dynamic service payloads.
const AnyObjectOutputSchema = z
  .object({})
  .passthrough()
  .describe('Structured JSON object returned by the Twiggy Genie service.');

function okResult(payload: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function errorResult(err: unknown) {
  if (err instanceof AppError) {
    const body = {
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    };
    return {
      isError: true as const,
      content: [{ type: 'text' as const, text: JSON.stringify(body, null, 2) }],
      structuredContent: body,
    };
  }
  const message = err instanceof Error ? err.message : 'Unexpected tool error.';
  const body = { error: { code: 'INTERNAL_ERROR', message } };
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: JSON.stringify(body, null, 2) }],
    structuredContent: body,
  };
}

function buildMcpServer(service: CommerceService, user: AuthenticatedUser): McpServer {
  const scopes = new Set<McpScope>(user.scopes ?? ['catalog:read', 'cart:write', 'order:write']);

  const runWithScope = async (
    toolName: string,
    requiredScope: McpScope,
    fn: () => Promise<Record<string, unknown>>,
  ) => {
    const start = Date.now();
    if (!scopes.has(requiredScope)) {
      const reason = `Token lacks required scope "${requiredScope}" for tool "${toolName}".`;
      service.recordAuditEvent(user.id, {
        channel: 'MCP',
        action: toolName,
        required_scope: requiredScope,
        token_label: user.tokenLabel,
        latency_ms: Date.now() - start,
        decision: 'BLOCKED',
        code: 'INSUFFICIENT_SCOPE',
        reason,
      });
      return errorResult(
        new AppError({
          status: 403,
          code: 'INSUFFICIENT_SCOPE',
          message: reason,
          details: { required_scope: requiredScope, token_scopes: [...scopes] },
        }),
      );
    }

    try {
      const data = await fn();
      service.recordAuditEvent(user.id, {
        channel: 'MCP',
        action: toolName,
        required_scope: requiredScope,
        token_label: user.tokenLabel,
        latency_ms: Date.now() - start,
        decision: 'PASS',
      });
      return okResult(data);
    } catch (err) {
      service.recordAuditEvent(user.id, {
        channel: 'MCP',
        action: toolName,
        required_scope: requiredScope,
        token_label: user.tokenLabel,
        latency_ms: Date.now() - start,
        decision: err instanceof AppError && err.status < 500 ? 'BLOCKED' : 'ERROR',
        code: err instanceof AppError ? err.code : 'INTERNAL_ERROR',
        reason: err instanceof Error ? err.message : 'Unexpected tool error.',
      });
      return errorResult(err);
    }
  };

  const server = new McpServer({
    name: 'twiggy-genie',
    version: '1.4.0',
  });

  server.registerTool(
    'get_user_profile',
    {
      description: 'Get authenticated user diet, allergens, city, address, wallet, and saved taste preferences.',
      inputSchema: {},
      outputSchema: AnyObjectOutputSchema,
    },
    async () =>
      runWithScope('get_user_profile', 'catalog:read', async () => {
        const prefs = await service.getPreferences(user);
        const wallet_balance = await service.getWalletBalance(user).catch(() => user.wallet_balance);
        return { ...service.getProfile(user), wallet_balance, ...prefs };
      }),
  );

  server.registerTool(
    'set_user_preference',
    {
      description: 'Save a non-safety taste preference key/value for the user.',
      inputSchema: {
        key: z.string().min(1).max(40),
        value: z.string().min(1).max(120),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ key, value }) =>
      runWithScope('set_user_preference', 'cart:write', async () =>
        service.setPreference(user, key, value),
      ),
  );

  server.registerTool(
    'search_restaurants',
    {
      description: 'Search restaurants filtered by city, cuisine, diet, Jain flag, spice, price, ETA, rating, and open status.',
      inputSchema: {
        city: z.string().optional(),
        cuisine: z.string().optional(),
        query: z.string().optional(),
        diet: DietEnum.optional(),
        jain: z.boolean().optional(),
        max_price: z.number().int().positive().optional(),
        max_total: z.number().int().positive().optional(),
        max_eta: z.number().int().positive().optional(),
        min_spice: z.number().int().min(0).max(5).optional(),
        max_spice: z.number().int().min(0).max(5).optional(),
        min_rating: z.number().min(0).max(5).optional(),
        only_open: z.boolean().optional(),
        sort: z.enum(['rating', 'eta', 'price']).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async (args) =>
      runWithScope('search_restaurants', 'catalog:read', async () =>
        service.searchRestaurants(user, args),
      ),
  );

  server.registerTool(
    'get_menu',
    {
      description: 'Get sanitized menu dishes for a restaurant ID (e.g. R001) with eligibility and allergen conflict flags.',
      inputSchema: {
        restaurant_id: z.string().regex(/^R\d{3}$/),
        safe_only: z.boolean().optional(),
        min_spice: z.number().int().min(0).max(5).optional(),
        max_spice: z.number().int().min(0).max(5).optional(),
        max_price: z.number().int().positive().optional(),
        max_total: z.number().int().positive().optional(),
        max_eta: z.number().int().positive().optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ restaurant_id, ...opts }) =>
      runWithScope('get_menu', 'catalog:read', async () =>
        service.getMenu(user, restaurant_id, opts),
      ),
  );

  server.registerTool(
    'add_to_cart',
    {
      description: 'Add a dish (e.g. D0001) to the cart after strict diet, allergen, open-hours, and modifier safety checks.',
      inputSchema: {
        dish_id: z.string().regex(/^D\d{4}$/),
        quantity: z.number().int().min(1).max(MAX_QTY_PER_ITEM).default(1),
        spice_override: z.number().int().min(0).max(5).optional(),
        modifiers: z.array(z.string().trim().min(1).max(40)).max(6).optional(),
        notes: z.string().trim().max(200).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ dish_id, quantity, spice_override, modifiers, notes }) =>
      runWithScope('add_to_cart', 'cart:write', async () =>
        service.addToCart(user, dish_id, quantity, {
          ...(spice_override !== undefined ? { spice_override } : {}),
          ...(modifiers ? { modifiers } : {}),
          ...(notes ? { notes } : {}),
        }),
      ),
  );

  server.registerTool(
    'update_cart_item',
    {
      description: 'Update quantity (0 removes) or customizations for a dish already in the cart.',
      inputSchema: {
        dish_id: z.string().regex(/^D\d{4}$/),
        quantity: z.number().int().min(0).max(MAX_QTY_PER_ITEM),
        spice_override: z.number().int().min(0).max(5).optional(),
        modifiers: z.array(z.string().trim().min(1).max(40)).max(6).optional(),
        notes: z.string().trim().max(200).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ dish_id, quantity, spice_override, modifiers, notes }) =>
      runWithScope('update_cart_item', 'cart:write', async () =>
        service.updateCartItem(user, dish_id, quantity, {
          ...(spice_override !== undefined ? { spice_override } : {}),
          ...(modifiers ? { modifiers } : {}),
          ...(notes ? { notes } : {}),
        }),
      ),
  );

  server.registerTool(
    'remove_from_cart',
    {
      description: 'Remove a dish from the active cart.',
      inputSchema: { dish_id: z.string().regex(/^D\d{4}$/) },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ dish_id }) =>
      runWithScope('remove_from_cart', 'cart:write', async () =>
        service.removeCartItem(user, dish_id),
      ),
  );

  server.registerTool(
    'clear_cart',
    {
      description: 'Clear all items from the active cart.',
      inputSchema: {},
      outputSchema: AnyObjectOutputSchema,
    },
    async () =>
      runWithScope('clear_cart', 'cart:write', async () => service.clearCart(user)),
  );

  server.registerTool(
    'view_cart',
    {
      description: 'Inspect active cart contents, GST, delivery fee, ETA, and safety policy receipts.',
      inputSchema: {},
      outputSchema: AnyObjectOutputSchema,
    },
    async () =>
      runWithScope('view_cart', 'catalog:read', async () => service.viewCart(user)),
  );

  server.registerTool(
    'preview_order',
    {
      description: 'Preview the active cart and mint a confirmation_id bound to cart hash, address hash, and total.',
      inputSchema: {
        confirm_high_value: z.boolean().optional(),
        previous_confirmation_id: z.string().optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async (args) =>
      runWithScope('preview_order', 'order:write', async () =>
        service.previewOrder(user, args),
      ),
  );

  server.registerTool(
    'place_order',
    {
      description: 'Atomically place an order with a valid confirmation_id and optional idempotency_key.',
      inputSchema: {
        confirmation_id: z.string().min(1),
        idempotency_key: z.string().max(120).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ confirmation_id, idempotency_key }) =>
      runWithScope('place_order', 'order:write', async () =>
        service.placeOrder(user, confirmation_id, idempotency_key),
      ),
  );

  server.registerTool(
    'list_orders',
    {
      description: 'List orders for the authenticated user.',
      inputSchema: {},
      outputSchema: AnyObjectOutputSchema,
    },
    async () =>
      runWithScope('list_orders', 'catalog:read', async () => ({
        orders: await service.listOrders(user),
      })),
  );

  server.registerTool(
    'track_order',
    {
      description: 'Track live status progression for an order ID.',
      inputSchema: { order_id: z.string().min(1) },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ order_id }) =>
      runWithScope('track_order', 'catalog:read', async () =>
        service.trackOrder(user, order_id),
      ),
  );

  server.registerTool(
    'cancel_order',
    {
      description: 'Cancel an order if it is still within the cancellable window.',
      inputSchema: { order_id: z.string().min(1) },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ order_id }) =>
      runWithScope('cancel_order', 'order:write', async () =>
        service.cancelOrder(user, order_id),
      ),
  );

  server.registerTool(
    'reorder',
    {
      description: 'Load items from a past order back into the cart, re-validating diet, allergens, and availability.',
      inputSchema: {
        order_id: z.string().min(1),
        replace_cart: z.boolean().default(true),
        skip_unavailable: z.boolean().default(true),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ order_id, replace_cart, skip_unavailable }) =>
      runWithScope('reorder', 'cart:write', async () =>
        service.reorder(user, order_id, { replace_cart, skip_unavailable }),
      ),
  );

  server.registerTool(
    'manage_standing_order',
    {
      description: 'Manage dry-run-only standing meal schedules (list, create, delete, dry_run).',
      inputSchema: {
        action: z.enum(['list', 'create', 'delete', 'dry_run']),
        schedule_id: z.string().optional(),
        label: z.string().min(2).max(80).optional(),
        day_of_week: z.enum(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'DAILY']).optional(),
        time_ist: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(),
        cuisine: z.string().max(40).optional(),
        max_total: z.number().int().min(50).max(5000).optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta: z.number().int().min(10).max(120).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async (args) =>
      runWithScope(
        'manage_standing_order',
        args.action === 'list' || args.action === 'dry_run' ? 'catalog:read' : 'cart:write',
        async () => {
          if (args.action === 'list') {
            return { schedules: await service.listStandingOrders(user) };
          }
          if (args.action === 'delete') {
            if (!args.schedule_id) {
              throw new AppError({ status: 400, code: 'SCHEDULE_ID_REQUIRED', message: 'schedule_id is required.' });
            }
            return service.deleteStandingOrder(user, args.schedule_id);
          }
          if (args.action === 'dry_run') {
            if (!args.schedule_id) {
              throw new AppError({ status: 400, code: 'SCHEDULE_ID_REQUIRED', message: 'schedule_id is required.' });
            }
            return service.dryRunStandingOrder(user, args.schedule_id);
          }
          if (!args.label || !args.time_ist) {
            throw new AppError({ status: 400, code: 'VALIDATION_ERROR', message: 'label and time_ist are required to create a schedule.' });
          }
          const created = await service.createStandingOrder(user, {
            label: args.label,
            day_of_week: args.day_of_week ?? 'FRI',
            time_ist: args.time_ist,
            cuisine: args.cuisine,
            max_total: args.max_total ?? 400,
            min_rating: args.min_rating,
            max_eta: args.max_eta,
          });
          return { schedule: created };
        },
      ),
  );

  // --- Batch 1 Tools ---
  server.registerTool(
    'list_addresses',
    {
      description: 'List saved delivery addresses with optional ETA preview for a restaurant.',
      inputSchema: { restaurant_id: z.string().regex(/^R\d{3}$/).optional() },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ restaurant_id }) =>
      runWithScope('list_addresses', 'catalog:read', async () =>
        service.batch1.listAddresses(user, restaurant_id),
      ),
  );

  server.registerTool(
    'get_delivery_preferences',
    {
      description: 'Get eco cutlery opt-out, drop-off preset, note, and tip settings for an address ("active" or ADR-*).',
      inputSchema: { address_id: z.string().trim().min(1).max(40).default('active') },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ address_id }) =>
      runWithScope('get_delivery_preferences', 'catalog:read', async () => ({
        address_id,
        preferences: service.batch1.getDeliveryPreferences(user, address_id),
      })),
  );

  server.registerTool(
    'update_eco_preferences',
    {
      description: 'Update cutlery opt-out, drop-off preset, note, and tip settings for an address.',
      inputSchema: {
        address_id: z.string().trim().min(1).max(40).default('active'),
        cutlery_opt_out: z.boolean().optional(),
        drop_off_preset: DropOffPresetEnum.optional(),
        drop_off_note: z.string().trim().max(140).nullable().optional(),
        tip: TipConfigSchema.optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ address_id, ...patch }) =>
      runWithScope('update_eco_preferences', 'cart:write', async () =>
        service.batch1.updateDeliveryPreferences(user, address_id, patch),
      ),
  );

  server.registerTool(
    'get_membership_status',
    {
      description: 'Get Twiggy One membership simulator plan, perks, coin balance, and monthly savings summary.',
      inputSchema: {},
      outputSchema: AnyObjectOutputSchema,
    },
    async () =>
      runWithScope('get_membership_status', 'catalog:read', async () =>
        service.batch1.getMembershipStatus(user),
      ),
  );

  server.registerTool(
    'get_checkout_quote',
    {
      description: 'Simulate checkout quote with Twiggy One delivery/surge waivers, platform fee, tip, and cashback coins.',
      inputSchema: {
        surge_fee: z.number().finite().min(0).max(200).optional(),
        include_platform_fee: z.boolean().optional(),
        address_id: z.string().trim().min(1).max(40).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async (args) =>
      runWithScope('get_checkout_quote', 'catalog:read', async () =>
        service.batch1.getCheckoutQuote(user, args),
      ),
  );

  // --- Batch 2 Tools ---
  server.registerTool(
    'search_by_nutrition',
    {
      description: 'Search safe open-restaurant dishes filtered by estimated macros (calories, protein, carbs, fat, fiber, sodium, sugar) and nutrition tags.',
      inputSchema: {
        city: z.string().optional(),
        cuisine: z.string().optional(),
        query: z.string().optional(),
        diet: DietEnum.optional(),
        jain_only: z.boolean().optional(),
        min_protein_g: z.number().finite().min(0).max(150).optional(),
        max_calories: z.number().finite().min(20).max(3000).optional(),
        max_carbs_g: z.number().finite().min(0).max(300).optional(),
        max_fat_g: z.number().finite().min(0).max(150).optional(),
        min_fiber_g: z.number().finite().min(0).max(60).optional(),
        max_sodium_mg: z.number().finite().min(0).max(5000).optional(),
        max_sugar_g: z.number().finite().min(0).max(150).optional(),
        tags: z.array(NutritionTagEnum).max(5).optional(),
        max_price: z.number().int().positive().optional(),
        max_total: z.number().int().positive().optional(),
        max_eta: z.number().int().positive().optional(),
        min_rating: z.number().min(0).max(5).optional(),
        only_open: z.boolean().optional(),
        sort: z
          .enum(['protein_desc', 'calories_asc', 'protein_value_desc', 'eta_asc', 'price_asc', 'rating_desc'])
          .optional(),
        limit: z.number().int().min(1).max(40).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async (args) =>
      runWithScope('search_by_nutrition', 'catalog:read', async () =>
        service.batch2.searchByNutrition(user, args),
      ),
  );

  server.registerTool(
    'get_dish_nutrition',
    {
      description: 'Get deterministic estimated nutrition macros and tags for a single dish ID (e.g. D0001).',
      inputSchema: { dish_id: z.string().regex(/^D\d{4}$/) },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ dish_id }) =>
      runWithScope('get_dish_nutrition', 'catalog:read', async () =>
        service.batch2.getDishNutrition(user, dish_id),
      ),
  );

  server.registerTool(
    'get_cart_nutrition_summary',
    {
      description: 'Get estimated macro totals and protein-per-₹100 for the active cart.',
      inputSchema: {},
      outputSchema: AnyObjectOutputSchema,
    },
    async () =>
      runWithScope('get_cart_nutrition_summary', 'catalog:read', async () =>
        service.batch2.getCartNutritionSummary(user),
      ),
  );

  server.registerTool(
    'get_context_recommendations',
    {
      description: 'Get weather- and IST meal-window-aware dish recommendations with rain ETA buffer and score breakdown.',
      inputSchema: {
        city: z.string().optional(),
        cuisine: z.string().optional(),
        diet: DietEnum.optional(),
        jain_only: z.boolean().optional(),
        max_total: z.number().int().positive().optional(),
        max_eta: z.number().int().positive().optional(),
        min_protein_g: z.number().finite().min(0).max(150).optional(),
        max_calories: z.number().finite().min(20).max(3000).optional(),
        weather_override: WeatherBucketEnum.optional(),
        meal_window_override: MealWindowEnum.optional(),
        mood: z.enum(['comfort', 'light', 'high_protein', 'spicy', 'quick']).optional(),
        limit: z.number().int().min(1).max(30).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async (args) =>
      runWithScope('get_context_recommendations', 'catalog:read', async () =>
        service.batch2.getContextRankedRecommendations(user, args),
      ),
  );

  server.registerTool(
    'compare_options',
    {
      description: 'Compare 2–5 dishes (dish_ids) OR 2–5 restaurants (restaurant_ids) side by side with safe winner badges and deltas.',
      inputSchema: {
        dish_ids: z.array(z.string().regex(/^D\d{4}$/)).min(2).max(5).optional(),
        restaurant_ids: z.array(z.string().regex(/^R\d{3}$/)).min(2).max(5).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async (args) =>
      runWithScope('compare_options', 'catalog:read', async () =>
        service.batch2.compareOptions(user, args),
      ),
  );

  server.registerTool(
    'get_collections',
    {
      description: 'List all 8 context-boosted curated meal collections, or pass slug to fetch matching dishes for one collection.',
      inputSchema: {
        slug: z
          .enum([
            'high-protein-fuel',
            'under-250-budget',
            'rainy-day-comfort',
            'light-and-balanced',
            'express-25-min',
            'jain-pure-picks',
            'late-night-cravings',
            'crowd-pleasers-top-rated',
          ])
          .optional(),
        city: z.string().optional(),
        max_total: z.number().int().positive().optional(),
        max_eta: z.number().int().positive().optional(),
        weather_override: WeatherBucketEnum.optional(),
        meal_window_override: MealWindowEnum.optional(),
        include_ineligible: z.boolean().optional(),
        limit: z.number().int().min(1).max(40).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ slug, ...params }) =>
      runWithScope('get_collections', 'catalog:read', async () =>
        slug
          ? service.batch2.getCollection(user, slug, params)
          : service.batch2.listCollections(user, params),
      ),
  );

  // --- Batch 3 Tools ---
  server.registerTool(
    'get_taste_memory',
    {
      description: 'Return the authenticated user non-safety taste memory profile (spice range, liked/disliked cuisines and ingredients, favorites, notes).',
      inputSchema: {},
      outputSchema: AnyObjectOutputSchema,
    },
    async () =>
      runWithScope('get_taste_memory', 'catalog:read', async () =>
        service.batch3.getTasteMemory(user),
      ),
  );

  server.registerTool(
    'update_taste_memory',
    {
      description: 'Update non-safety taste memory preferences (never overrides diet or allergen safety checks).',
      inputSchema: {
        preferred_spice_min: z.number().int().min(0).max(5).nullable().optional(),
        preferred_spice_max: z.number().int().min(0).max(5).nullable().optional(),
        liked_cuisines: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
        disliked_cuisines: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
        liked_ingredients: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
        disliked_ingredients: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
        favorite_dish_ids: z.array(z.string().regex(/^D\d{4}$/)).max(12).optional(),
        notes: z.string().trim().max(200).nullable().optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async (args) =>
      runWithScope('update_taste_memory', 'cart:write', async () =>
        service.batch3.updateTasteMemory(user, args),
      ),
  );

  server.registerTool(
    'submit_order_review',
    {
      description: 'Submit a 1–5 star rating and optional text review for an order with deterministic sentiment analysis.',
      inputSchema: {
        order_id: z.string().min(1),
        rating: z.number().int().min(1).max(5),
        text: z.string().trim().max(400).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async (args) =>
      runWithScope('submit_order_review', 'cart:write', async () =>
        service.batch3.submitOrderReview(user, args),
      ),
  );

  server.registerTool(
    'list_reviews',
    {
      description: 'List submitted order reviews and average rating/sentiment, optionally filtered by restaurant_id.',
      inputSchema: {
        restaurant_id: z.string().regex(/^R\d{3}$/).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ restaurant_id }) =>
      runWithScope('list_reviews', 'catalog:read', async () =>
        service.batch3.listReviews(user, restaurant_id),
      ),
  );

  server.registerTool(
    'get_order_analytics',
    {
      description: 'Get personal order and spend analytics (monthly spend, top cuisines, restaurants, dishes, peak IST window, cancellation rate).',
      inputSchema: {},
      outputSchema: AnyObjectOutputSchema,
    },
    async () =>
      runWithScope('get_order_analytics', 'catalog:read', async () =>
        service.batch3.getOrderAnalytics(user),
      ),
  );

  // --- Batch 4 Tools ---
  server.registerTool(
    'create_group_room',
    {
      description: 'Create a shareable group order room (GRP-XXXX).',
      inputSchema: {
        title: z.string().trim().min(1).max(60).optional(),
        host_name: z.string().trim().min(1).max(40).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async (args) =>
      runWithScope('create_group_room', 'cart:write', async () =>
        service.batch4.createGroupRoom(user, args),
      ),
  );

  server.registerTool(
    'list_group_rooms',
    {
      description: 'List all group order rooms hosted by the authenticated user.',
      inputSchema: {},
      outputSchema: AnyObjectOutputSchema,
    },
    async () =>
      runWithScope('list_group_rooms', 'catalog:read', async () =>
        service.batch4.listGroupRooms(user),
      ),
  );

  server.registerTool(
    'join_group_room',
    {
      description: 'Add a participant display name to an open group order room.',
      inputSchema: {
        code: z.string().trim().min(1).max(20),
        participant_name: z.string().trim().min(1).max(40),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ code, participant_name }) =>
      runWithScope('join_group_room', 'cart:write', async () =>
        service.batch4.joinGroupRoom(user, code, participant_name),
      ),
  );

  server.registerTool(
    'add_group_room_item',
    {
      description: 'Add a dish to an open group order room on behalf of a participant.',
      inputSchema: {
        code: z.string().trim().min(1).max(20),
        participant_name: z.string().trim().min(1).max(40),
        dish_id: z.string().regex(/^D\d{4}$/),
        quantity: z.number().int().min(1).max(20).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ code, participant_name, dish_id, quantity }) =>
      runWithScope('add_group_room_item', 'cart:write', async () =>
        service.batch4.addItemToGroupRoom(user, code, { participant_name, dish_id, quantity }),
      ),
  );

  server.registerTool(
    'split_group_bill',
    {
      description: 'Split a group room bill evenly, itemized, or by custom percentages.',
      inputSchema: {
        code: z.string().trim().min(1).max(20),
        mode: SplitModeEnum,
        custom_percents: z.record(z.string(), z.number().finite().min(0).max(100)).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ code, mode, custom_percents }) =>
      runWithScope('split_group_bill', 'catalog:read', async () =>
        service.batch4.splitGroupBill(user, code, { mode, custom_percents }),
      ),
  );

  server.registerTool(
    'list_coupons',
    {
      description: 'List all available promo codes in the coupon catalog.',
      inputSchema: {},
      outputSchema: AnyObjectOutputSchema,
    },
    async () =>
      runWithScope('list_coupons', 'catalog:read', async () =>
        service.batch4.listCoupons(),
      ),
  );

  server.registerTool(
    'preview_coupon',
    {
      description: 'Validate and simulate a promo code discount against the active cart or explicit subtotal.',
      inputSchema: {
        code: z.string().trim().min(1).max(30),
        subtotal: z.number().finite().min(0).max(100_000).optional(),
      },
      outputSchema: AnyObjectOutputSchema,
    },
    async ({ code, subtotal }) =>
      runWithScope('preview_coupon', 'catalog:read', async () =>
        service.batch4.applyCouponPreview(user, code, subtotal),
      ),
  );

  return server;
}

export async function handleMcpPost(req: Request, res: Response, service: CommerceService) {
  res.setHeader('X-MCP-Manifest-SHA256', MCP_MANIFEST_SHA256);
  const user = req.user;
  if (!user) {
    res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required.' } });
    return;
  }

  const server = buildMcpServer(service, user);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
}

export function handleMcpMethodNotAllowed(_req: Request, res: Response) {
  res.setHeader('Allow', 'POST');
  res.status(405).json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed. Use POST /mcp (stateless Streamable HTTP).' },
    id: null,
  });
}