import { existsSync } from 'node:fs';
import { join } from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { ADVERSARIAL_SCENARIOS, runAdversarialScenario } from './adversarial.js';
import type { GenieAgent } from './agent.js';
import { getCityContext } from './context.js';
import { MAX_QTY_PER_ITEM } from './domain.js';
import { handleMcpMethodNotAllowed, handleMcpPost } from './mcp.js';
import { demoPayments } from './payments.js';
import { createRateLimiter } from './security.js';
import type { CommerceService } from './service.js';
import { AppError, type User } from './types.js';

export type McpScope = 'catalog:read' | 'cart:write' | 'order:write';

declare global {
  namespace Express {
    interface Request {
      user?: User;
      bearerToken?: string;
      tokenScopes?: McpScope[];
    }
  }
}

export interface CreateAppOptions {
  agent?: GenieAgent;
  staticDir?: string;
  weatherEnabled?: boolean;
  chatRateLimitPerMin?: number;
}

const DietEnum = z.enum(['jain', 'veg', 'eggetarian', 'nonveg']);
const McpScopeEnum = z.enum(['catalog:read', 'cart:write', 'order:write']);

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
  amount: z.number().positive().max(200_000),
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

function writeSse(res: Response, event: string, data: unknown) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function createApp(service: CommerceService, allowedOrigins: string[], opts: CreateAppOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  const restCors = cors({
    origin: (origin, cb) => {
      if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin)) return cb(null, true);
      return cb(null, false);
    },
    exposedHeaders: ['Mcp-Session-Id'],
  });

  const mcpCors = cors({
    origin: true,
    methods: ['POST', 'GET', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Accept', 'Authorization', 'Mcp-Session-Id', 'Mcp-Protocol-Version', 'Last-Event-ID'],
    exposedHeaders: ['Mcp-Session-Id'],
  });

  const authLimit = createRateLimiter({ windowMs: 60_000, max: 40 });
  const evalLimit = createRateLimiter({ windowMs: 60_000, max: 60 });
  const mcpLimit = createRateLimiter({ windowMs: 60_000, max: 180 });
  const chatLimit = createRateLimiter({ windowMs: 60_000, max: opts.chatRateLimitPerMin ?? 20 });

  const makeRequireAuth = (setWwwAuth = false) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = req.headers.authorization;
      if (!auth?.startsWith('Bearer ')) {
        throw new AppError({ status: 401, code: 'UNAUTHORIZED', message: 'Authorization: Bearer <token> required.' });
      }
      const token = auth.slice(7).trim();
      const user = await service.authenticateToken(token);
      req.user = user;
      req.bearerToken = token;
      req.tokenScopes = (user as User & { scopes?: McpScope[] }).scopes ?? [
        'catalog:read',
        'cart:write',
        'order:write',
      ];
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

  app.get('/healthz', restCors, async (_req, res) => {
    const dbOk = await service.store.ping();
    const counts = await service.store.getCatalogCounts();
    res.json({
      ok: dbOk,
      db: dbOk ? 'up' : 'down',
      uptime_s: Math.round(process.uptime()),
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

  // --- Scoped MCP Token Minting ---
  app.post('/api/mcp/tokens', authLimit, requireAuth, async (req, res) => {
    const body = MintMcpTokenSchema.parse(req.body ?? {});
    const svc = service as CommerceService & {
      createScopedMcpToken?: (
        user: User,
        opts: { scopes: McpScope[]; ttl_minutes: number; label?: string },
      ) => Promise<unknown>;
    };
    if (!svc.createScopedMcpToken) {
      throw new AppError({
        status: 501,
        code: 'NOT_IMPLEMENTED',
        message: 'Add createScopedMcpToken() in src/service.ts to mint scoped MCP tokens.',
      });
    }
    res.status(201).json(await svc.createScopedMcpToken(req.user!, body));
  });

  app.get('/api/profile', requireAuth, async (req, res) => {
    const prefs = await service.getPreferences(req.user!);
    const wallet_balance = await service.getWalletBalance(req.user!).catch(() => req.user!.wallet_balance);
    res.json({ ...service.getProfile(req.user!), wallet_balance, ...prefs });
  });

  app.patch('/api/profile', requireAuth, async (req, res) => {
    const body = ProfilePatchSchema.parse(req.body);
    res.json(await service.updateProfile(req.user!, body));
  });

  app.get('/api/context', requireAuth, async (req, res) => {
    const ctx = await getCityContext(req.user!.city, req.user!.lat, req.user!.lng, new Date(), opts.weatherEnabled ?? true);
    res.json({
      ...ctx,
      llm: opts.agent ? opts.agent.getProviderStatus() : { mode: 'none', degraded_only: true },
    });
  });

  app.get('/api/restaurants', requireAuth, async (req, res) => {
    const q = req.query;
    const data = await service.searchRestaurants(req.user!, {
      city: typeof q.city === 'string' ? q.city : undefined,
      cuisine: typeof q.cuisine === 'string' ? q.cuisine : undefined,
      query: typeof q.query === 'string' ? q.query : undefined,
      diet: typeof q.diet === 'string' ? DietEnum.parse(q.diet) : undefined,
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

  app.get('/api/restaurants/:id/menu', requireAuth, async (req, res) => {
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

  app.get('/api/cart', requireAuth, async (req, res) => {
    res.json(await service.viewCart(req.user!));
  });

  app.post('/api/cart/items', requireAuth, async (req, res) => {
    const body = AddCartSchema.parse(req.body);
    const customizations = {
      ...(body.spice_override !== undefined ? { spice_override: body.spice_override } : {}),
      ...(body.modifiers.length > 0 ? { modifiers: body.modifiers } : {}),
      ...(body.notes ? { notes: body.notes } : {}),
    };
    const svc = service as CommerceService & {
      addToCart: (user: User, dishId: string, qty: number, opts?: typeof customizations) => Promise<unknown>;
    };
    res.status(201).json(await svc.addToCart(req.user!, body.dish_id, body.quantity, customizations));
  });

  app.patch('/api/cart/items/:dishId', requireAuth, async (req, res) => {
    const body = UpdateCartSchema.parse(req.body);
    const customizations = {
      ...(body.spice_override !== undefined ? { spice_override: body.spice_override } : {}),
      ...(body.modifiers !== undefined ? { modifiers: body.modifiers } : {}),
      ...(body.notes !== undefined ? { notes: body.notes } : {}),
    };
    const svc = service as CommerceService & {
      updateCartItem: (user: User, dishId: string, qty: number, opts?: typeof customizations) => Promise<unknown>;
    };
    res.json(await svc.updateCartItem(req.user!, String(req.params.dishId), body.quantity, customizations));
  });

  app.delete('/api/cart/items/:dishId', requireAuth, async (req, res) => {
    res.json(await service.removeCartItem(req.user!, String(req.params.dishId)));
  });

  app.delete('/api/cart', requireAuth, async (req, res) => {
    res.json(await service.clearCart(req.user!));
  });

  app.post('/api/orders/preview', requireAuth, async (req, res) => {
    const body = PreviewSchema.parse(req.body ?? {});
    res.json(await service.previewOrder(req.user!, body));
  });

  // --- Twiggy Pay Demo Payment Infrastructure (zero real money) ---
  app.post('/api/payments/intents', requireAuth, async (req, res) => {
    const body = CreatePaymentIntentSchema.parse(req.body);
    const intent = demoPayments.createIntent(req.user!.id, body.confirmation_id, body.amount);
    res.status(201).json(intent);
  });

  app.get('/api/payments/:id', requireAuth, async (req, res) => {
    res.json(demoPayments.getIntent(req.user!.id, String(req.params.id)));
  });

  app.post('/api/payments/:id/confirm', requireAuth, async (req, res) => {
    const body = ConfirmPaymentSchema.parse(req.body);
    const intent = await demoPayments.confirmIntent(req.user!.id, String(req.params.id), body, {
      debitWallet: (amount) => service.store.debitWallet(req.user!.id, amount),
    });
    if (intent.status === 'FAILED') {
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

  app.post('/api/orders', requireAuth, async (req, res) => {
    const body = PlaceOrderSchema.parse(req.body);
    const headerKey = req.headers['idempotency-key'];
    const idemKey =
      (typeof headerKey === 'string' && headerKey.trim()) || body.idempotency_key || undefined;

    let paymentMeta: { paymentMethod?: any; paymentIntentId?: string; paymentReference?: string | null } | undefined;
    if (body.payment_intent_id) {
      try {
        const intent = demoPayments.getIntent(req.user!.id, body.payment_intent_id);
        paymentMeta = {
          paymentMethod: intent.method,
          paymentIntentId: intent.id,
          paymentReference: intent.reference,
        };
      } catch {
        // non-fatal if intent missing
      }
    }

    const order = await service.placeOrder(req.user!, body.confirmation_id, idemKey, paymentMeta);
    if (body.payment_intent_id) {
      try {
        demoPayments.attachOrder(req.user!.id, body.payment_intent_id, order.id);
      } catch {
        // non-fatal if intent missing
      }
    }
    res.status(order.replayed ? 200 : 201).json(order);
  });

  app.get('/api/orders', requireAuth, async (req, res) => {
    res.json({ orders: await service.listOrders(req.user!) });
  });

  app.get('/api/orders/:id', requireAuth, async (req, res) => {
    res.json(await service.trackOrder(req.user!, String(req.params.id)));
  });

  // --- One-Tap Reorder ---
  app.post('/api/orders/:id/reorder', requireAuth, async (req, res) => {
    const body = ReorderSchema.parse(req.body ?? {});
    const orderId = String(req.params.id);
    const pastOrder = await service.trackOrder(req.user!, orderId);

    if (body.replace_cart) {
      await service.clearCart(req.user!);
    }

    const added: Array<{ dish_id: string; quantity: number }> = [];
    const skipped: Array<{ dish_id: string; reason: string }> = [];

    const items = (pastOrder as { items?: Array<{ dish_id: string; quantity: number }> }).items ?? [];
    for (const item of items) {
      try {
        await service.addToCart(req.user!, item.dish_id, item.quantity);
        added.push({ dish_id: item.dish_id, quantity: item.quantity });
      } catch (err) {
        if (!body.skip_unavailable) throw err;
        skipped.push({
          dish_id: item.dish_id,
          reason: err instanceof Error ? err.message : 'Item unavailable or blocked by safety check.',
        });
      }
    }

    res.json({
      reordered_from: orderId,
      added,
      skipped,
      cart: await service.viewCart(req.user!),
    });
  });

  // --- Standing Orders / Zero-Click Meal Scheduler (Dry-Run Only) ---
  app.get('/api/schedules', requireAuth, async (req, res) => {
    res.json({ schedules: await service.listStandingOrders(req.user!) });
  });

  app.post('/api/schedules', requireAuth, async (req, res) => {
    const body = CreateScheduleSchema.parse(req.body);
    res.status(201).json(await service.createStandingOrder(req.user!, body));
  });

  app.delete('/api/schedules/:id', requireAuth, async (req, res) => {
    res.json(await service.deleteStandingOrder(req.user!, String(req.params.id)));
  });

  app.post('/api/schedules/:id/dry-run', requireAuth, async (req, res) => {
    res.json(await service.dryRunStandingOrder(req.user!, String(req.params.id)));
  });

  app.post('/api/schedules/:id/approve', requireAuth, async (req, res) => {
    res.json(await service.approveStandingOrder(req.user!, String(req.params.id)));
  });

  // --- M3A: SSE Live Order Tracking (Bearer header auth via fetch streaming) ---
  app.get('/api/orders/:id/stream', requireAuth, async (req, res) => {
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

  app.post('/api/orders/:id/cancel', requireAuth, async (req, res) => {
    const orderId = String(req.params.id);
    const cancelled = await service.cancelOrder(req.user!, orderId);
    const refund = await demoPayments.refundByOrderIdAsync(req.user!.id, orderId, (amount) =>
      service.creditWallet(req.user!, amount),
    );
    res.json({ ...cancelled, ...(refund ? { refund } : {}) });
  });

  // --- M3A: Streaming Genie Agent Chat ---
  app.post('/api/chat/stream', chatLimit, requireAuth, async (req, res) => {
    if (!opts.agent) {
      throw new AppError({ status: 503, code: 'AGENT_UNAVAILABLE', message: 'Genie agent is not enabled.' });
    }
    const body = ChatStreamSchema.parse(req.body);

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
  app.get('/api/demo/adversarial', requireAuth, (_req, res) => {
    res.json({ scenarios: ADVERSARIAL_SCENARIOS });
  });

  app.post('/api/demo/adversarial', evalLimit, requireAuth, async (req, res) => {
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