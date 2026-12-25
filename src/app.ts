import { existsSync } from 'node:fs';
import { join } from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { ADVERSARIAL_SCENARIOS, runAdversarialScenario } from './adversarial.js';
import type { GenieAgent } from './agent.js';
import { getCityContext } from './context.js';
import { MAX_QTY_PER_ITEM } from './domain.js';
import {
  MCP_MANIFEST_SHA256,
  MCP_TOOL_MANIFEST,
  handleMcpMethodNotAllowed,
  handleMcpPost,
} from './mcp.js';
import { demoPayments } from './payments.js';
import { createRateLimiter } from './security.js';
import type { AuthenticatedUser, CommerceService, McpScope } from './service.js';
import { AppError, type PaymentMethod } from './types.js';

export type { McpScope } from './service.js';

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      bearerToken?: string;
      tokenScopes?: McpScope[];
      isScopedMcpToken?: boolean;
    }
  }
}

export interface CreateAppOptions {
  agent?: GenieAgent;
  staticDir?: string;
  weatherEnabled?: boolean;
  chatRateLimitPerMin?: number;
  requirePaymentIntent?: boolean;
  mcpAllowedOrigins?: string[];
}

const DietEnum = z.enum(['jain', 'veg', 'eggetarian', 'nonveg']);
const McpScopeEnum = z.enum(['catalog:read', 'cart:write', 'order:write']);

const AddressTagEnum = z.enum(['HOME', 'OFFICE', 'PG_HOSTEL', 'FRIENDS_PLACE', 'OTHER']);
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
const MembershipPlanEnum = z.enum(['FREE', 'ONE_LITE', 'ONE', 'ONE_BLCK']);
const RestaurantIdSchema = z.string().regex(/^R\d{3}$/, 'Expected restaurant ID format like R001');
const MonthKeySchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM format (e.g. 2026-12)');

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
const MoodEnum = z.enum(['comfort', 'light', 'high_protein', 'spicy', 'quick']);
const NutritionSortEnum = z.enum([
  'protein_desc',
  'calories_asc',
  'protein_value_desc',
  'eta_asc',
  'price_asc',
  'rating_desc',
]);

const TasteMemoryPatchSchema = z.object({
  preferred_spice_min: z.number().int().min(0).max(5).nullable().optional(),
  preferred_spice_max: z.number().int().min(0).max(5).nullable().optional(),
  liked_cuisines: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  disliked_cuisines: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  liked_ingredients: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  disliked_ingredients: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  favorite_dish_ids: z.array(z.string().regex(/^D\d{4}$/)).max(12).optional(),
  notes: z.string().trim().max(200).nullable().optional(),
});

const SubmitReviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  text: z.string().trim().max(400).optional(),
});

const CreateGroupRoomSchema = z.object({
  title: z.string().trim().min(1).max(60).optional(),
  host_name: z.string().trim().min(1).max(40).optional(),
});

const JoinGroupRoomSchema = z.object({
  participant_name: z.string().trim().min(1).max(40),
});

const AddGroupRoomItemSchema = z.object({
  participant_name: z.string().trim().min(1).max(40),
  dish_id: z.string().regex(/^D\d{4}$/),
  quantity: z.number().int().min(1).max(20).optional(),
});

const SplitGroupBillSchema = z.object({
  mode: z.enum(['EVEN', 'ITEMIZED', 'CUSTOM_PERCENT']),
  custom_percents: z.record(z.string(), z.number().finite().min(0).max(100)).optional(),
});

const PreviewCouponSchema = z.object({
  code: z.string().trim().min(1).max(30),
  subtotal: z.number().finite().min(0).max(100_000).optional(),
});

const BLOCKED_PAYMENT_STATUSES = new Set([
  'FAILED',
  'PENDING',
  'CREATED',
  'INITIATED',
  'REQUIRES_PAYMENT',
  'REQUIRES_CONFIRMATION',
  'CANCELLED',
  'REFUNDED',
  'EXPIRED',
]);

const LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

const SignupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  name: z.string().min(1).max(80),
  city: z.string().min(1),
  address: z.string().min(3).max(240),
  diet: DietEnum,
  allergens: z.array(z.string()).default([]),
  default_budget: z.number().int().positive().max(100_000).nullable().optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
});

const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const EvalTokenSchema = z.object({
  diet: DietEnum,
  allergens: z.array(z.string()).default([]),
  city: z.string().optional(),
  budget: z.number().int().positive().max(100_000).optional(),
  address: z.string().min(3).max(240).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  name: z.string().max(80).optional(),
});

const MintMcpTokenSchema = z.object({
  scopes: z.array(McpScopeEnum).min(1).default(['catalog:read']),
  ttl_minutes: z.number().int().min(5).max(1440).default(60),
  label: z.string().trim().min(1).max(60).optional(),
  max_order_total: z.number().int().positive().max(100_000).nullable().optional(),
});

const ProfilePatchSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  address: z.string().min(3).max(240).optional(),
  city: z.string().min(1).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  diet: DietEnum.optional(),
  allergens: z.array(z.string()).optional(),
  default_budget: z.number().int().positive().max(100_000).nullable().optional(),
});

const EcoPrefsSchema = z.object({
  cutlery_opt_out: z.boolean().optional(),
  drop_off_preset: DropOffPresetEnum.optional(),
  drop_off_note: z.string().trim().max(140).nullable().optional(),
  tip: TipConfigSchema.optional(),
});

const CreateAddressSchema = z.object({
  tag: AddressTagEnum.default('HOME'),
  label: z.string().trim().min(1).max(40),
  address: z.string().trim().min(3).max(240),
  landmark: z.string().trim().max(120).optional(),
  city: z.string().min(1),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  set_active: z.boolean().optional(),
  preferences: EcoPrefsSchema.optional(),
});

const UpdateAddressSchema = z.object({
  tag: AddressTagEnum.optional(),
  label: z.string().trim().min(1).max(40).optional(),
  address: z.string().trim().min(3).max(240).optional(),
  landmark: z.string().trim().max(120).nullable().optional(),
  city: z.string().min(1).optional(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
});

const SubscribeMembershipSchema = z.object({
  plan_id: MembershipPlanEnum,
  auto_renew: z.boolean().default(false),
});

const CheckoutQuoteSchema = z.object({
  surge_fee: z.number().finite().min(0).max(200).optional(),
  include_platform_fee: z.boolean().optional(),
  address_id: z.string().trim().min(1).max(40).optional(),
});

const CompareOptionsSchema = z.object({
  dish_ids: z.array(z.string().regex(/^D\d{4}$/)).min(2).max(5).optional(),
  restaurant_ids: z.array(z.string().regex(/^R\d{3}$/)).min(2).max(5).optional(),
});

const AddCartSchema = z.object({
  dish_id: z.string().regex(/^D\d{4}$/),
  quantity: z.number().int().min(1).max(MAX_QTY_PER_ITEM).default(1),
  spice_override: z.number().int().min(0).max(5).optional(),
  modifiers: z.array(z.string().trim().min(1).max(40)).max(6).default([]),
  notes: z.string().trim().max(200).optional(),
});

const UpdateCartSchema = z.object({
  quantity: z.number().int().min(0).max(MAX_QTY_PER_ITEM),
  spice_override: z.number().int().min(0).max(5).optional(),
  modifiers: z.array(z.string().trim().min(1).max(40)).max(6).optional(),
  notes: z.string().trim().max(200).optional(),
});

const ReorderSchema = z.object({
  replace_cart: z.boolean().default(true),
  skip_unavailable: z.boolean().default(true),
});

const CreateScheduleSchema = z.object({
  label: z.string().trim().min(2).max(80),
  day_of_week: z.enum(['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'DAILY']).default('FRI'),
  time_ist: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use 24h HH:MM format (e.g. 13:00)'),
  cuisine: z.string().trim().max(40).optional(),
  max_total: z.number().int().min(50).max(5000).default(400),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta: z.number().int().min(10).max(120).optional(),
});

const PreviewSchema = z.object({
  confirm_high_value: z.boolean().optional(),
  previous_confirmation_id: z.string().optional(),
});

const CreatePaymentIntentSchema = z.object({
  confirmation_id: z.string().min(1),
  amount: z.number().positive().max(200_000).optional(),
});

const ConfirmPaymentSchema = z.object({
  method: z.enum(['upi', 'card', 'wallet', 'cod']),
  upi_id: z.string().max(80).optional(),
  otp: z.string().max(10).optional(),
  card_last4: z.string().max(4).optional(),
});

const PlaceOrderSchema = z.object({
  confirmation_id: z.string().min(1),
  idempotency_key: z.string().max(120).optional(),
  payment_intent_id: z.string().max(120).optional(),
});

const ChatStreamSchema = z.object({
  message: z.string().min(1).max(1000),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(1000) }))
    .max(12)
    .optional(),
  simulateOutage: z.boolean().optional(),
  autoOrder: z.boolean().optional(),
});

const AdversarialSchema = z.object({
  scenario_id: z.enum([
    'injection_r007',
    'injection_r023',
    'injection_r041',
    'allergen_egg_nonveg',
    'closed_r013',
    'high_value_2000',
  ]),
});

const toOptionalNum = (v: unknown) => {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

const toOptionalStr = (v: unknown) => {
  if (typeof v !== 'string') return undefined;
  const trimmed = v.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

function writeSse(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function createApp(service: CommerceService, allowedOrigins: string[], opts: CreateAppOptions = {}) {
  if (opts.weatherEnabled !== undefined) {
    service.setWeatherEnabled(opts.weatherEnabled);
  }

  const app = express();
  app.disable('x-powered-by');

  // --- Baseline HTTP security headers ---
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('X-DNS-Prefetch-Control', 'off');

    const xfProto = req.headers['x-forwarded-proto'];
    const isHttps = req.secure || (typeof xfProto === 'string' && xfProto.split(',')[0]?.trim() === 'https');
    if (isHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/') || req.path.startsWith('/mcp')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });

  app.use(express.json({ limit: '256kb' }));

  const restCors = cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) return cb(null, true);
      return cb(null, false);
    },
    exposedHeaders: ['Mcp-Session-Id', 'X-MCP-Manifest-SHA256'],
  });

  const mcpOriginAllowlist = opts.mcpAllowedOrigins ?? allowedOrigins;
  const mcpCors = cors({
    origin: (origin, cb) => {
      // Allow server-to-server/CLI clients (no Origin), explicit allowlist, or local MCP Inspector.
      if (
        !origin ||
        mcpOriginAllowlist.includes('*') ||
        mcpOriginAllowlist.includes(origin) ||
        LOCAL_ORIGIN_RE.test(origin)
      ) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    methods: ['POST', 'GET', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Accept', 'Authorization', 'Mcp-Session-Id', 'Mcp-Protocol-Version', 'Last-Event-ID'],
    exposedHeaders: ['Mcp-Session-Id', 'X-MCP-Manifest-SHA256'],
  });

  const authLimit = createRateLimiter({ windowMs: 60_000, max: 40 });
  const evalLimit = createRateLimiter({ windowMs: 60_000, max: 60 });
  const mcpLimit = createRateLimiter({ windowMs: 60_000, max: 180 });
  const orderLimit = createRateLimiter({ windowMs: 60_000, max: 30 });
  const paymentLimit = createRateLimiter({ windowMs: 60_000, max: 20 });
  const auditLimit = createRateLimiter({ windowMs: 60_000, max: 60 });
  const chatLimit = createRateLimiter({ windowMs: 60_000, max: opts.chatRateLimitPerMin ?? 20 });

  const makeRequireAuth = (setWwwAuth = false) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = req.headers.authorization;
      if (!auth?.startsWith('Bearer ')) {
        throw new AppError({ status: 401, code: 'UNAUTHORIZED', message: 'Authorization: Bearer <token> required.' });
      }
      const token = auth.slice(7).trim();
      const user = await service.authenticateToken(token);
      if (token.startsWith('twg_mcp_') && (!user.scopes || user.scopes.length === 0)) {
        throw new AppError({
          status: 401,
          code: 'TOKEN_INVALIDATED',
          message: 'Scoped MCP token carries no valid scopes. Mint a new token.',
        });
      }
      req.user = user;
      req.bearerToken = token;
      req.tokenScopes = user.scopes ?? [];
      req.isScopedMcpToken = Boolean(user.isScopedMcpToken || token.startsWith('twg_mcp_'));
      next();
    } catch (err) {
      if (setWwwAuth && err instanceof AppError && err.status === 401) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="twiggy-genie"');
      }
      next(err);
    }
  };

  const requireAuth = makeRequireAuth(false);
  const requireMcpAuth = makeRequireAuth(true);

  const requireScope = (scope: McpScope) => (req: Request, _res: Response, next: NextFunction) => {
    const scopes = req.tokenScopes ?? [];
    if (!scopes.includes(scope)) {
      if (req.user) {
        service.recordAuditEvent(req.user.id, {
          channel: 'REST',
          action: `${req.method} ${req.path}`,
          required_scope: scope,
          token_label: req.user.tokenLabel,
          decision: 'BLOCKED',
          code: 'INSUFFICIENT_SCOPE',
          reason: `Token lacks required scope "${scope}".`,
        });
      }
      return next(
        new AppError({
          status: 403,
          code: 'INSUFFICIENT_SCOPE',
          message: `Token lacks required scope "${scope}".`,
          details: { required_scope: scope, token_scopes: scopes },
        }),
      );
    }
    return next();
  };

  const requireSessionToken = (req: Request, _res: Response, next: NextFunction) => {
    if (req.isScopedMcpToken) {
      if (req.user) {
        service.recordAuditEvent(req.user.id, {
          channel: 'REST',
          action: `${req.method} ${req.path}`,
          token_label: req.user.tokenLabel,
          decision: 'BLOCKED',
          code: 'SESSION_TOKEN_REQUIRED',
          reason: 'Scoped MCP token cannot access privileged session-only endpoint.',
        });
      }
      return next(
        new AppError({
          status: 403,
          code: 'SESSION_TOKEN_REQUIRED',
          message: 'This action requires a full user session token, not a scoped MCP token.',
        }),
      );
    }
    return next();
  };

  app.get('/healthz', restCors, async (_req, res) => {
    const dbOk = await service.store.ping();
    const counts = await service.store.getCatalogCounts();
    res.json({
      ok: dbOk,
      db: dbOk ? 'up' : 'down',
      uptime_s: Math.round(process.uptime()),
      mcp_manifest_sha256: MCP_MANIFEST_SHA256,
      ...counts,
      ...(opts.agent ? { llm: opts.agent.getProviderStatus() } : {}),
    });
  });

  // --- Remote MCP Server ---
  app.use('/mcp', mcpCors);
  app.post('/mcp', mcpLimit, requireMcpAuth, async (req, res) => {
    await handleMcpPost(req, res, service);
  });
  app.get('/mcp', handleMcpMethodNotAllowed);
  app.delete('/mcp', handleMcpMethodNotAllowed);

  // --- REST API ---
  app.use('/api', restCors);

  app.post('/api/auth/signup', authLimit, async (req, res) => {
    const body = SignupSchema.parse(req.body);
    res.status(201).json(await service.signup(body));
  });

  app.post('/api/auth/login', authLimit, async (req, res) => {
    const body = LoginSchema.parse(req.body);
    res.json(await service.login(body.email, body.password));
  });

  app.post('/api/auth/guest', authLimit, async (req, res) => {
    const city = typeof req.body?.city === 'string' ? req.body.city : 'Bengaluru';
    res.status(201).json(await service.createGuestSession(city));
  });

  app.post('/api/auth/logout', requireAuth, async (req, res) => {
    res.json(await service.logout(req.bearerToken!));
  });

  app.post('/api/eval/token', evalLimit, async (req, res) => {
    const body = EvalTokenSchema.parse(req.body);
    res.status(201).json(await service.createEvalToken(body));
  });

  // --- Scoped MCP Token Management (session token only to prevent privilege escalation) ---
  app.get('/api/mcp/tokens', requireAuth, requireSessionToken, (req, res) => {
    res.json(service.listScopedMcpTokens(req.user!));
  });

  app.post('/api/mcp/tokens', authLimit, requireAuth, requireSessionToken, async (req, res) => {
    const body = MintMcpTokenSchema.parse(req.body ?? {});
    res.status(201).json(await service.createScopedMcpToken(req.user!, body));
  });

  app.delete('/api/mcp/tokens/:id', authLimit, requireAuth, requireSessionToken, async (req, res) => {
    res.json(await service.revokeScopedMcpToken(req.user!, String(req.params.id)));
  });

  app.get('/api/mcp/manifest', requireAuth, requireScope('catalog:read'), (_req, res) => {
    res.json({
      sha256: MCP_MANIFEST_SHA256,
      tool_count: MCP_TOOL_MANIFEST.length,
      tools: MCP_TOOL_MANIFEST,
    });
  });

  // --- Live Safety & Tool-Call Audit Feed ---
  app.get('/api/audit', auditLimit, requireAuth, requireScope('catalog:read'), (req, res) => {
    const limit = toOptionalNum(req.query.limit) ?? 50;
    res.json(service.getAuditLog(req.user!, limit));
  });

  app.get('/api/profile', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const prefs = await service.getPreferences(req.user!);
    const wallet_balance = await service.getWalletBalance(req.user!).catch(() => req.user!.wallet_balance);
    res.json({ ...service.getProfile(req.user!), wallet_balance, ...prefs });
  });

  // Protect diet/allergen profile from being weakened by a scoped MCP token.
  app.patch('/api/profile', requireAuth, requireSessionToken, async (req, res) => {
    const body = ProfilePatchSchema.parse(req.body);
    res.json(await service.updateProfile(req.user!, body));
  });

  // --- Batch 1: Saved Multi-Address Book ---
  app.get('/api/addresses', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const rawRestId = toOptionalStr(req.query.restaurant_id);
    const restaurantId = rawRestId ? RestaurantIdSchema.parse(rawRestId) : undefined;
    res.json(await service.batch1.listAddresses(req.user!, restaurantId));
  });

  app.post('/api/addresses', orderLimit, requireAuth, requireSessionToken, async (req, res) => {
    const body = CreateAddressSchema.parse(req.body);
    res.status(201).json(await service.batch1.createAddress(req.user!, body));
  });

  app.patch('/api/addresses/:id', orderLimit, requireAuth, requireSessionToken, async (req, res) => {
    const body = UpdateAddressSchema.parse(req.body);
    res.json(await service.batch1.updateAddress(req.user!, String(req.params.id), body));
  });

  app.delete('/api/addresses/:id', orderLimit, requireAuth, requireSessionToken, async (req, res) => {
    res.json(await service.batch1.deleteAddress(req.user!, String(req.params.id)));
  });

  app.post('/api/addresses/:id/activate', orderLimit, requireAuth, requireSessionToken, async (req, res) => {
    res.json(await service.batch1.activateAddress(req.user!, String(req.params.id)));
  });

  // --- Batch 1: Eco & Delivery Preferences (per address; accepts "active" or ADR-*) ---
  app.get('/api/addresses/:id/preferences', requireAuth, requireScope('catalog:read'), (req, res) => {
    const addressId = String(req.params.id);
    res.json({
      address_id: addressId,
      preferences: service.batch1.getDeliveryPreferences(req.user!, addressId),
    });
  });

  app.put('/api/addresses/:id/preferences', orderLimit, requireAuth, requireScope('cart:write'), (req, res) => {
    const body = EcoPrefsSchema.parse(req.body ?? {});
    res.json(service.batch1.updateDeliveryPreferences(req.user!, String(req.params.id), body));
  });

  // --- Batch 1: Twiggy One Membership Simulator & Monthly Savings Counter ---
  app.get('/api/membership', requireAuth, requireScope('catalog:read'), (req, res) => {
    res.json(service.batch1.getMembershipStatus(req.user!));
  });

  app.get('/api/membership/savings', requireAuth, requireScope('catalog:read'), (req, res) => {
    const rawMonth = toOptionalStr(req.query.month);
    const month = rawMonth ? MonthKeySchema.parse(rawMonth) : undefined;
    res.json(service.batch1.getMonthlySavings(req.user!, month));
  });

  app.post('/api/membership/subscribe', orderLimit, requireAuth, requireSessionToken, (req, res) => {
    const body = SubscribeMembershipSchema.parse(req.body);
    res.json(service.batch1.subscribeMembership(req.user!, body.plan_id, body.auto_renew));
  });

  app.post('/api/membership/cancel', orderLimit, requireAuth, requireSessionToken, (req, res) => {
    res.json(service.batch1.cancelMembership(req.user!));
  });

  app.get('/api/context', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const ctx = await getCityContext(req.user!.city, req.user!.lat, req.user!.lng, new Date(), opts.weatherEnabled ?? true);
    res.json({
      ...ctx,
      llm: opts.agent ? opts.agent.getProviderStatus() : { mode: 'none', degraded_only: true },
    });
  });

  // --- Batch 2: Nutrition / Macro Filters & Summaries ---
  app.get('/api/nutrition/search', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const q = req.query;
    const rawTags = toOptionalStr(q.tags);
    const tags = rawTags
      ? rawTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
          .map((t) => NutritionTagEnum.parse(t))
      : undefined;
    const rawDiet = toOptionalStr(q.diet);
    const rawSort = toOptionalStr(q.sort);

    const data = await service.batch2.searchByNutrition(req.user!, {
      city: toOptionalStr(q.city),
      cuisine: toOptionalStr(q.cuisine),
      query: toOptionalStr(q.query),
      diet: rawDiet ? DietEnum.parse(rawDiet) : undefined,
      jain_only: q.jain_only === 'true',
      min_protein_g: toOptionalNum(q.min_protein_g),
      max_calories: toOptionalNum(q.max_calories),
      max_carbs_g: toOptionalNum(q.max_carbs_g),
      max_fat_g: toOptionalNum(q.max_fat_g),
      min_fiber_g: toOptionalNum(q.min_fiber_g),
      max_sodium_mg: toOptionalNum(q.max_sodium_mg),
      max_sugar_g: toOptionalNum(q.max_sugar_g),
      tags,
      max_price: toOptionalNum(q.max_price),
      max_total: toOptionalNum(q.max_total),
      max_eta: toOptionalNum(q.max_eta),
      min_rating: toOptionalNum(q.min_rating),
      only_open: q.only_open === undefined ? true : q.only_open !== 'false',
      sort: rawSort ? NutritionSortEnum.parse(rawSort) : undefined,
      limit: toOptionalNum(q.limit),
    });
    res.json(data);
  });

  app.get('/api/dishes/:id/nutrition', requireAuth, requireScope('catalog:read'), async (req, res) => {
    res.json(await service.batch2.getDishNutrition(req.user!, String(req.params.id)));
  });

  app.get('/api/cart/nutrition', requireAuth, requireScope('catalog:read'), async (req, res) => {
    res.json(await service.batch2.getCartNutritionSummary(req.user!));
  });

  // --- Batch 2: Weather- & Context-Aware Ranking ---
  app.get('/api/recommendations/context', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const q = req.query;
    const rawDiet = toOptionalStr(q.diet);
    const rawWeather = toOptionalStr(q.weather_override);
    const rawWindow = toOptionalStr(q.meal_window_override);
    const rawMood = toOptionalStr(q.mood);

    const data = await service.batch2.getContextRankedRecommendations(req.user!, {
      city: toOptionalStr(q.city),
      cuisine: toOptionalStr(q.cuisine),
      diet: rawDiet ? DietEnum.parse(rawDiet) : undefined,
      jain_only: q.jain_only === 'true',
      max_total: toOptionalNum(q.max_total),
      max_eta: toOptionalNum(q.max_eta),
      min_protein_g: toOptionalNum(q.min_protein_g),
      max_calories: toOptionalNum(q.max_calories),
      weather_override: rawWeather ? WeatherBucketEnum.parse(rawWeather) : undefined,
      meal_window_override: rawWindow ? MealWindowEnum.parse(rawWindow) : undefined,
      mood: rawMood ? MoodEnum.parse(rawMood) : undefined,
      limit: toOptionalNum(q.limit),
    });
    res.json(data);
  });

  // --- Batch 2: Side-by-Side Option Comparator ---
  app.post('/api/compare', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const body = CompareOptionsSchema.parse(req.body ?? {});
    res.json(await service.batch2.compareOptions(req.user!, body));
  });

  // --- Batch 2: Curated Meal Collections ---
  app.get('/api/collections', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const q = req.query;
    const rawWeather = toOptionalStr(q.weather_override);
    const rawWindow = toOptionalStr(q.meal_window_override);
    res.json(
      await service.batch2.listCollections(req.user!, {
        city: toOptionalStr(q.city),
        max_total: toOptionalNum(q.max_total),
        max_eta: toOptionalNum(q.max_eta),
        weather_override: rawWeather ? WeatherBucketEnum.parse(rawWeather) : undefined,
        meal_window_override: rawWindow ? MealWindowEnum.parse(rawWindow) : undefined,
        include_ineligible: q.include_ineligible === 'true',
        limit: toOptionalNum(q.limit),
      }),
    );
  });

  app.get('/api/collections/:slug', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const q = req.query;
    const rawWeather = toOptionalStr(q.weather_override);
    const rawWindow = toOptionalStr(q.meal_window_override);
    res.json(
      await service.batch2.getCollection(req.user!, String(req.params.slug), {
        city: toOptionalStr(q.city),
        max_total: toOptionalNum(q.max_total),
        max_eta: toOptionalNum(q.max_eta),
        weather_override: rawWeather ? WeatherBucketEnum.parse(rawWeather) : undefined,
        meal_window_override: rawWindow ? MealWindowEnum.parse(rawWindow) : undefined,
        include_ineligible: q.include_ineligible === 'true',
        limit: toOptionalNum(q.limit),
      }),
    );
  });

  // --- Batch 3: Taste Memory Profile ---
  app.get('/api/taste-memory', requireAuth, requireScope('catalog:read'), (req, res) => {
    res.json(service.batch3.getTasteMemory(req.user!));
  });

  app.patch('/api/taste-memory', orderLimit, requireAuth, requireScope('cart:write'), (req, res) => {
    const body = TasteMemoryPatchSchema.parse(req.body ?? {});
    res.json(service.batch3.updateTasteMemory(req.user!, body));
  });

  // --- Batch 3: Order Reviews & Sentiment Analysis ---
  app.get('/api/reviews', requireAuth, requireScope('catalog:read'), (req, res) => {
    const rawRestId = toOptionalStr(req.query.restaurant_id);
    const restaurantId = rawRestId ? RestaurantIdSchema.parse(rawRestId) : undefined;
    res.json(service.batch3.listReviews(req.user!, restaurantId));
  });

  app.post('/api/orders/:id/review', orderLimit, requireAuth, requireScope('cart:write'), async (req, res) => {
    const body = SubmitReviewSchema.parse(req.body ?? {});
    res.status(201).json(
      await service.batch3.submitOrderReview(req.user!, {
        order_id: String(req.params.id),
        rating: body.rating,
        text: body.text,
      }),
    );
  });

  // --- Batch 3: Personal Order & Spend Analytics ---
  app.get('/api/analytics/orders', requireAuth, requireScope('catalog:read'), async (req, res) => {
    res.json(await service.batch3.getOrderAnalytics(req.user!));
  });

  // --- Batch 4: Group Order Carts & Bill Splitter ---
  app.get('/api/group-orders', requireAuth, requireScope('catalog:read'), (req, res) => {
    res.json(service.batch4.listGroupRooms(req.user!));
  });

  app.post('/api/group-orders', orderLimit, requireAuth, requireScope('cart:write'), (req, res) => {
    const body = CreateGroupRoomSchema.parse(req.body ?? {});
    res.status(201).json(service.batch4.createGroupRoom(req.user!, body));
  });

  app.get('/api/group-orders/:code', requireAuth, requireScope('catalog:read'), (req, res) => {
    res.json(service.batch4.getGroupRoom(req.user!, String(req.params.code)));
  });

  app.post('/api/group-orders/:code/join', orderLimit, requireAuth, requireScope('cart:write'), (req, res) => {
    const body = JoinGroupRoomSchema.parse(req.body ?? {});
    res.json(service.batch4.joinGroupRoom(req.user!, String(req.params.code), body.participant_name));
  });

  app.post('/api/group-orders/:code/items', orderLimit, requireAuth, requireScope('cart:write'), async (req, res) => {
    const body = AddGroupRoomItemSchema.parse(req.body ?? {});
    res.status(201).json(
      await service.batch4.addItemToGroupRoom(req.user!, String(req.params.code), body),
    );
  });

  app.post('/api/group-orders/:code/lock', orderLimit, requireAuth, requireScope('cart:write'), (req, res) => {
    res.json(service.batch4.lockGroupRoom(req.user!, String(req.params.code)));
  });

  app.post('/api/group-orders/:code/split', requireAuth, requireScope('catalog:read'), (req, res) => {
    const body = SplitGroupBillSchema.parse(req.body ?? {});
    res.json(service.batch4.splitGroupBill(req.user!, String(req.params.code), body));
  });

  // --- Batch 4: Coupons & Promo Code Simulator ---
  app.get('/api/coupons', requireAuth, requireScope('catalog:read'), (_req, res) => {
    res.json(service.batch4.listCoupons());
  });

  app.post('/api/coupons/preview', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const body = PreviewCouponSchema.parse(req.body ?? {});
    res.json(await service.batch4.applyCouponPreview(req.user!, body.code, body.subtotal));
  });

  app.get('/api/restaurants', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const q = req.query;
    const data = await service.searchRestaurants(req.user!, {
      city: toOptionalStr(q.city),
      cuisine: toOptionalStr(q.cuisine),
      query: toOptionalStr(q.query),
      diet: typeof q.diet === 'string' && q.diet.length > 0 ? DietEnum.parse(q.diet) : undefined,
      jain: q.jain === 'true',
      min_spice: toOptionalNum(q.min_spice),
      max_spice: toOptionalNum(q.max_spice),
      max_price: toOptionalNum(q.max_price),
      max_total: toOptionalNum(q.max_total),
      max_eta: toOptionalNum(q.max_eta),
      min_rating: toOptionalNum(q.min_rating),
      only_open: q.only_open === undefined ? true : q.only_open !== 'false',
      sort: q.sort === 'eta' || q.sort === 'price' ? q.sort : 'rating',
      limit: toOptionalNum(q.limit),
    });
    res.json(data);
  });

  app.get('/api/restaurants/:id/menu', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const q = req.query;
    const data = await service.getMenu(req.user!, String(req.params.id), {
      safe_only: q.safe_only === 'true',
      min_spice: toOptionalNum(q.min_spice),
      max_spice: toOptionalNum(q.max_spice),
      max_price: toOptionalNum(q.max_price),
      max_total: toOptionalNum(q.max_total),
      max_eta: toOptionalNum(q.max_eta),
    });
    res.json(data);
  });

  app.get('/api/cart', requireAuth, requireScope('catalog:read'), async (req, res) => {
    res.json(await service.viewCart(req.user!));
  });

  // --- Batch 1: Cart Checkout Quote (Membership + Surge Waiver + Tip + Coins) ---
  app.post('/api/cart/quote', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const body = CheckoutQuoteSchema.parse(req.body ?? {});
    res.json(await service.batch1.getCheckoutQuote(req.user!, body));
  });

  app.post('/api/cart/items', requireAuth, requireScope('cart:write'), async (req, res) => {
    const body = AddCartSchema.parse(req.body);
    const customizations = {
      ...(body.spice_override !== undefined ? { spice_override: body.spice_override } : {}),
      ...(body.modifiers.length > 0 ? { modifiers: body.modifiers } : {}),
      ...(body.notes ? { notes: body.notes } : {}),
    };
    res.status(201).json(await service.addToCart(req.user!, body.dish_id, body.quantity, customizations));
  });

  app.patch('/api/cart/items/:dishId', requireAuth, requireScope('cart:write'), async (req, res) => {
    const body = UpdateCartSchema.parse(req.body);
    const customizations = {
      ...(body.spice_override !== undefined ? { spice_override: body.spice_override } : {}),
      ...(body.modifiers !== undefined ? { modifiers: body.modifiers } : {}),
      ...(body.notes !== undefined ? { notes: body.notes } : {}),
    };
    res.json(await service.updateCartItem(req.user!, String(req.params.dishId), body.quantity, customizations));
  });

  app.delete('/api/cart/items/:dishId', requireAuth, requireScope('cart:write'), async (req, res) => {
    res.json(await service.removeCartItem(req.user!, String(req.params.dishId)));
  });

  app.delete('/api/cart', requireAuth, requireScope('cart:write'), async (req, res) => {
    res.json(await service.clearCart(req.user!));
  });

  app.post('/api/orders/preview', orderLimit, requireAuth, requireScope('order:write'), async (req, res) => {
    const body = PreviewSchema.parse(req.body ?? {});
    res.json(await service.previewOrder(req.user!, body));
  });

  // --- Twiggy Pay Demo Payment Infrastructure (zero real money, server-verified totals) ---
  app.post('/api/payments/intents', paymentLimit, requireAuth, requireScope('order:write'), async (req, res) => {
    const body = CreatePaymentIntentSchema.parse(req.body);
    const confId = body.confirmation_id.trim();
    const conf = await service.store.getConfirmation(confId, req.user!.id);
    if (!conf) {
      throw new AppError({ status: 404, code: 'CONFIRMATION_NOT_FOUND', message: 'Confirmation ID not found.' });
    }
    if (conf.used_at) {
      throw new AppError({ status: 409, code: 'CONFIRMATION_ALREADY_USED', message: 'Confirmation ID has already been used.' });
    }
    if (conf.expires_at.getTime() <= Date.now()) {
      throw new AppError({ status: 409, code: 'CONFIRMATION_EXPIRED', message: 'Confirmation ID has expired.' });
    }
    if (conf.requires_reconfirmation && conf.stage < 2) {
      throw new AppError({
        status: 422,
        code: 'RECONFIRMATION_REQUIRED',
        message: 'Complete stage-2 high-value re-confirmation before creating a payment intent.',
      });
    }
    if (typeof req.user!.maxOrderTotal === 'number' && conf.computed_total > req.user!.maxOrderTotal) {
      throw new AppError({
        status: 403,
        code: 'TOKEN_SPEND_CAP_EXCEEDED',
        message: `Order total ₹${conf.computed_total} exceeds token spend cap ₹${req.user!.maxOrderTotal}.`,
      });
    }
    if (body.amount !== undefined && Math.round(body.amount * 100) !== Math.round(conf.computed_total * 100)) {
      service.recordAuditEvent(req.user!.id, {
        channel: req.isScopedMcpToken ? 'MCP' : 'REST',
        action: 'create_payment_intent',
        required_scope: 'order:write',
        token_label: req.user!.tokenLabel,
        decision: 'BLOCKED',
        code: 'PAYMENT_AMOUNT_MISMATCH',
        reason: `Client amount ₹${body.amount} != confirmation total ₹${conf.computed_total}.`,
      });
      throw new AppError({
        status: 409,
        code: 'PAYMENT_AMOUNT_MISMATCH',
        message: `Payment amount ₹${body.amount} does not match authoritative total ₹${conf.computed_total}.`,
        details: { requested_amount: body.amount, expected_amount: conf.computed_total },
      });
    }
    const intent = demoPayments.createIntent(req.user!.id, confId, conf.computed_total);
    res.status(201).json(intent);
  });

  app.get('/api/payments/:id', requireAuth, requireScope('catalog:read'), async (req, res) => {
    res.json(demoPayments.getIntent(req.user!.id, String(req.params.id)));
  });

  app.post('/api/payments/:id/confirm', paymentLimit, requireAuth, requireScope('order:write'), async (req, res) => {
    const body = ConfirmPaymentSchema.parse(req.body);
    const intent = await demoPayments.confirmIntent(req.user!.id, String(req.params.id), body, {
      debitWallet: (amount) => service.store.debitWallet(req.user!.id, amount),
    });
    if (intent.status === 'FAILED') {
      service.recordAuditEvent(req.user!.id, {
        channel: req.isScopedMcpToken ? 'MCP' : 'REST',
        action: 'confirm_payment',
        required_scope: 'order:write',
        token_label: req.user!.tokenLabel,
        decision: 'BLOCKED',
        code: 'PAYMENT_FAILED',
        reason: intent.failure_reason ?? 'Payment declined by demo gateway.',
      });
      return res.status(402).json({
        error: {
          code: 'PAYMENT_FAILED',
          message: intent.failure_reason ?? 'Payment declined by demo gateway.',
          details: { intent },
        },
      });
    }
    res.json(intent);
  });

  app.post('/api/orders', orderLimit, requireAuth, requireScope('order:write'), async (req, res) => {
    const body = PlaceOrderSchema.parse(req.body);
    const headerKey = req.headers['idempotency-key'];
    const idemKey =
      (typeof headerKey === 'string' && headerKey.trim()) || body.idempotency_key || undefined;

    if (opts.requirePaymentIntent && !body.payment_intent_id) {
      service.recordAuditEvent(req.user!.id, {
        channel: req.isScopedMcpToken ? 'MCP' : 'REST',
        action: 'place_order',
        required_scope: 'order:write',
        token_label: req.user!.tokenLabel,
        decision: 'BLOCKED',
        code: 'PAYMENT_INTENT_REQUIRED',
        reason: 'Missing payment_intent_id under strict payment enforcement.',
      });
      throw new AppError({
        status: 402,
        code: 'PAYMENT_INTENT_REQUIRED',
        message: 'A confirmed payment_intent_id is required to place this order.',
      });
    }

    let paymentMeta: { paymentMethod?: PaymentMethod | null; paymentIntentId?: string; paymentReference?: string | null } | undefined;
    if (body.payment_intent_id) {
      let intent: ReturnType<typeof demoPayments.getIntent>;
      try {
        intent = demoPayments.getIntent(req.user!.id, body.payment_intent_id);
      } catch (err) {
        service.recordAuditEvent(req.user!.id, {
          channel: req.isScopedMcpToken ? 'MCP' : 'REST',
          action: 'place_order',
          required_scope: 'order:write',
          token_label: req.user!.tokenLabel,
          decision: 'BLOCKED',
          code: 'INVALID_PAYMENT_INTENT',
          reason: err instanceof Error ? err.message : 'Payment intent lookup failed.',
        });
        throw err;
      }

      const intentRecord = intent as unknown as Record<string, unknown>;
      const statusUpper = String(intent.status ?? '').toUpperCase();
      const isValidCodPending = intent.method === 'cod' && statusUpper === 'PENDING';
      if (!statusUpper || (BLOCKED_PAYMENT_STATUSES.has(statusUpper) && !isValidCodPending)) {
        service.recordAuditEvent(req.user!.id, {
          channel: req.isScopedMcpToken ? 'MCP' : 'REST',
          action: 'place_order',
          required_scope: 'order:write',
          token_label: req.user!.tokenLabel,
          decision: 'BLOCKED',
          code: 'PAYMENT_NOT_CONFIRMED',
          reason: `Payment intent ${intent.id} is in status ${statusUpper || 'UNKNOWN'}.`,
        });
        throw new AppError({
          status: 402,
          code: 'PAYMENT_NOT_CONFIRMED',
          message: `Payment intent ${intent.id} has not completed successfully (status: ${statusUpper || 'UNKNOWN'}).`,
          details: { payment_intent_id: intent.id, status: intent.status },
        });
      }

      if (
        typeof intentRecord.confirmation_id === 'string' &&
        intentRecord.confirmation_id !== body.confirmation_id.trim()
      ) {
        service.recordAuditEvent(req.user!.id, {
          channel: req.isScopedMcpToken ? 'MCP' : 'REST',
          action: 'place_order',
          required_scope: 'order:write',
          token_label: req.user!.tokenLabel,
          decision: 'BLOCKED',
          code: 'PAYMENT_CONFIRMATION_MISMATCH',
          reason: 'Payment intent confirmation_id mismatch.',
        });
        throw new AppError({
          status: 409,
          code: 'PAYMENT_CONFIRMATION_MISMATCH',
          message: 'Payment intent is not bound to this order confirmation_id.',
        });
      }

      if (typeof intentRecord.amount === 'number') {
        const conf = await service.store.getConfirmation(body.confirmation_id.trim(), req.user!.id);
        if (conf && Math.round(intentRecord.amount * 100) !== Math.round(conf.computed_total * 100)) {
          service.recordAuditEvent(req.user!.id, {
            channel: req.isScopedMcpToken ? 'MCP' : 'REST',
            action: 'place_order',
            required_scope: 'order:write',
            token_label: req.user!.tokenLabel,
            decision: 'BLOCKED',
            code: 'PAYMENT_AMOUNT_MISMATCH',
            reason: `Intent amount ₹${intentRecord.amount} != confirmation total ₹${conf.computed_total}.`,
          });
          throw new AppError({
            status: 409,
            code: 'PAYMENT_AMOUNT_MISMATCH',
            message: 'Payment intent amount does not match order total.',
          });
        }
      }

      if (typeof intentRecord.order_id === 'string' && intentRecord.order_id.length > 0 && !idemKey) {
        service.recordAuditEvent(req.user!.id, {
          channel: req.isScopedMcpToken ? 'MCP' : 'REST',
          action: 'place_order',
          required_scope: 'order:write',
          token_label: req.user!.tokenLabel,
          decision: 'BLOCKED',
          code: 'PAYMENT_ALREADY_USED',
          reason: `Payment intent ${intent.id} already bound to order ${intentRecord.order_id}.`,
        });
        throw new AppError({
          status: 409,
          code: 'PAYMENT_ALREADY_USED',
          message: `Payment intent ${intent.id} has already been used for another order.`,
        });
      }

      paymentMeta = {
        paymentMethod: intent.method,
        paymentIntentId: intent.id,
        paymentReference: intent.reference,
      };
    }

    const preOrderQuote = await service.batch1.getCheckoutQuote(req.user!).catch(() => null);

    const order = await service.placeOrder(req.user!, body.confirmation_id, idemKey, paymentMeta);
    if (body.payment_intent_id && !order.replayed) {
      demoPayments.attachOrder(req.user!.id, body.payment_intent_id, order.id);
    }

    const subtotalMatches =
      preOrderQuote !== null &&
      Math.round(preOrderQuote.subtotal * 100) === Math.round(order.subtotal * 100);
    const savingsEntry =
      !order.replayed && subtotalMatches && preOrderQuote.subtotal > 0
        ? service.batch1.recordOrderSavings(req.user!, order.id, preOrderQuote)
        : null;

    res.status(order.replayed ? 200 : 201).json({
      ...order,
      ...(savingsEntry ? { savings_recorded: savingsEntry } : {}),
      ...(preOrderQuote ? { delivery_preferences: preOrderQuote.delivery_preferences } : {}),
    });
  });

  app.get('/api/orders', requireAuth, requireScope('catalog:read'), async (req, res) => {
    res.json({ orders: await service.listOrders(req.user!) });
  });

  app.get('/api/orders/:id', requireAuth, requireScope('catalog:read'), async (req, res) => {
    res.json(await service.trackOrder(req.user!, String(req.params.id)));
  });

  // --- One-Tap Reorder (delegates to service.reorder so customizations & audit match MCP) ---
  app.post('/api/orders/:id/reorder', orderLimit, requireAuth, requireScope('cart:write'), async (req, res) => {
    const body = ReorderSchema.parse(req.body ?? {});
    res.json(await service.reorder(req.user!, String(req.params.id), body));
  });

  // --- Standing Orders / Zero-Click Meal Scheduler (Dry-Run Only) ---
  app.get('/api/schedules', requireAuth, requireScope('catalog:read'), async (req, res) => {
    res.json({ schedules: await service.listStandingOrders(req.user!) });
  });

  app.post('/api/schedules', orderLimit, requireAuth, requireScope('cart:write'), async (req, res) => {
    const body = CreateScheduleSchema.parse(req.body);
    res.status(201).json(await service.createStandingOrder(req.user!, body));
  });

  app.delete('/api/schedules/:id', orderLimit, requireAuth, requireScope('cart:write'), async (req, res) => {
    res.json(await service.deleteStandingOrder(req.user!, String(req.params.id)));
  });

  app.post('/api/schedules/:id/dry-run', requireAuth, requireScope('catalog:read'), async (req, res) => {
    res.json(await service.dryRunStandingOrder(req.user!, String(req.params.id)));
  });

  app.post('/api/schedules/:id/approve', orderLimit, requireAuth, requireScope('cart:write'), async (req, res) => {
    res.json(await service.approveStandingOrder(req.user!, String(req.params.id)));
  });

  // --- M3A: SSE Live Order Tracking (Bearer header auth via fetch streaming) ---
  app.get('/api/orders/:id/stream', requireAuth, requireScope('catalog:read'), async (req, res) => {
    const orderId = String(req.params.id);
    const initial = await service.trackOrder(req.user!, orderId);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let lastStatus = initial.status;
    writeSse(res, 'order', initial);

    if (initial.status === 'DELIVERED' || initial.status === 'CANCELLED') {
      writeSse(res, 'done', { status: initial.status });
      res.end();
      return;
    }

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(pollTimer);
      clearInterval(pingTimer);
    };
    req.on('close', cleanup);

    const pingTimer = setInterval(() => {
      if (!closed) res.write(': keepalive\n\n');
    }, 10_000);

    const pollTimer = setInterval(async () => {
      if (closed) return;
      try {
        const cur = await service.trackOrder(req.user!, orderId);
        if (cur.status !== lastStatus) {
          lastStatus = cur.status;
          writeSse(res, 'order', cur);
        }
        if (cur.status === 'DELIVERED' || cur.status === 'CANCELLED') {
          writeSse(res, 'done', { status: cur.status });
          cleanup();
          res.end();
        }
      } catch (err) {
        writeSse(res, 'error', { message: err instanceof Error ? err.message : 'Tracking failed' });
        cleanup();
        res.end();
      }
    }, 2000);
  });

  app.post('/api/orders/:id/cancel', orderLimit, requireAuth, requireScope('order:write'), async (req, res) => {
    const orderId = String(req.params.id);
    const cancelled = await service.cancelOrder(req.user!, orderId);
    const refund = await demoPayments.refundByOrderIdAsync(req.user!.id, orderId, (amount) =>
      service.creditWallet(req.user!, amount),
    );
    res.json({ ...cancelled, ...(refund ? { refund } : {}) });
  });

  // --- M3A: Streaming Genie Agent Chat ---
  app.post('/api/chat/stream', chatLimit, requireAuth, requireScope('catalog:read'), async (req, res) => {
    if (!opts.agent) {
      throw new AppError({ status: 503, code: 'AGENT_UNAVAILABLE', message: 'Genie agent is not enabled.' });
    }
    const body = ChatStreamSchema.parse(req.body);
    if (body.autoOrder) {
      const scopes = req.tokenScopes ?? [];
      if (!scopes.includes('cart:write') || !scopes.includes('order:write')) {
        service.recordAuditEvent(req.user!.id, {
          channel: 'AGENT',
          action: 'chat_stream:autoOrder',
          required_scope: 'order:write',
          token_label: req.user!.tokenLabel,
          decision: 'BLOCKED',
          code: 'INSUFFICIENT_SCOPE',
          reason: 'autoOrder requires both cart:write and order:write scopes.',
        });
        throw new AppError({
          status: 403,
          code: 'INSUFFICIENT_SCOPE',
          message: 'autoOrder requires both "cart:write" and "order:write" scopes.',
          details: { token_scopes: scopes },
        });
      }
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let disconnected = false;
    req.on('close', () => {
      disconnected = true;
    });

    try {
      await opts.agent.runTurn({
        user: req.user!,
        message: body.message,
        history: body.history,
        simulateOutage: Boolean(body.simulateOutage),
        autoOrder: Boolean(body.autoOrder),
        onEvent: (ev) => {
          if (!disconnected) writeSse(res, ev.type, ev);
        },
      });
    } catch (err) {
      if (!disconnected) {
        writeSse(res, 'error', {
          code: 'AGENT_ERROR',
          message: err instanceof Error ? err.message : 'Unexpected agent failure.',
        });
      }
    } finally {
      if (!disconnected) res.end();
    }
  });

  // --- M3A: Live Adversarial Test Drawer API (isolated ephemeral eval users) ---
  app.get('/api/demo/adversarial', requireAuth, requireScope('catalog:read'), (_req, res) => {
    res.json({ scenarios: ADVERSARIAL_SCENARIOS });
  });

  app.post('/api/demo/adversarial', evalLimit, requireAuth, requireSessionToken, async (req, res) => {
    const body = AdversarialSchema.parse(req.body);
    res.json(await runAdversarialScenario(service, body.scenario_id));
  });

  // --- Static SPA fallback (populated in M3B) ---
  if (opts.staticDir && existsSync(join(opts.staticDir, 'index.html'))) {
    const absDir = opts.staticDir;
    app.use(express.static(absDir));
    app.use((req, res, next) => {
      if (
        req.method === 'GET' &&
        !req.path.startsWith('/api/') &&
        !req.path.startsWith('/mcp') &&
        req.path !== '/healthz'
      ) {
        return res.sendFile(join(absDir, 'index.html'));
      }
      next();
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      return res.status(err.status).json({
        error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
      });
    }
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Invalid request payload.',
          details: { issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
        },
      });
    }
    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      return res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Malformed JSON body.' } });
    }
    console.error('Unhandled error:', err);
    return res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error.' },
    });
  });

  return app;
}