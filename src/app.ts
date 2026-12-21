import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { MAX_QTY_PER_ITEM } from './domain.js';
import { handleMcpMethodNotAllowed, handleMcpPost } from './mcp.js';
import { createRateLimiter } from './security.js';
import type { CommerceService } from './service.js';
import { AppError, type User } from './types.js';

declare global {
  namespace Express {
    interface Request {
      user?: User;
      bearerToken?: string;
    }
  }
}

const DietEnum = z.enum(['jain', 'veg', 'eggetarian', 'nonveg']);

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
});

const UpdateCartSchema = z.object({
  quantity: z.number().int().min(0).max(MAX_QTY_PER_ITEM),
});

const PreviewSchema = z.object({
  confirm_high_value: z.boolean().optional(),
  previous_confirmation_id: z.string().optional(),
});

const PlaceOrderSchema = z.object({
  confirmation_id: z.string().min(1),
  idempotency_key: z.string().max(120).optional(),
});

const toOptionalNum = (v: unknown) => {
  if (v === undefined || v === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

export function createApp(service: CommerceService, allowedOrigins: string[]) {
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

  // Bearer-only MCP endpoint allows browser-based MCP clients (e.g. MCP Inspector) without cookies
  const mcpCors = cors({
    origin: true,
    methods: ['POST', 'GET', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Accept', 'Authorization', 'Mcp-Session-Id', 'Mcp-Protocol-Version', 'Last-Event-ID'],
    exposedHeaders: ['Mcp-Session-Id'],
  });

  const authLimit = createRateLimiter({ windowMs: 60_000, max: 40 });
  const evalLimit = createRateLimiter({ windowMs: 60_000, max: 60 });
  const mcpLimit = createRateLimiter({ windowMs: 60_000, max: 180 });

  const makeRequireAuth = (setWwwAuth = false) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      const auth = req.headers.authorization;
      if (!auth?.startsWith('Bearer ')) {
        throw new AppError({ status: 401, code: 'UNAUTHORIZED', message: 'Authorization: Bearer <token> required.' });
      }
      const token = auth.slice(7).trim();
      req.user = await service.authenticateToken(token);
      req.bearerToken = token;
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
    res.json({ ok: dbOk, db: dbOk ? 'up' : 'down', uptime_s: Math.round(process.uptime()), ...counts });
  });

  // --- Remote MCP Server (Streamable HTTP, per-user bearer auth) ---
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

  // Required automated grader contract
  app.post('/api/eval/token', evalLimit, async (req, res) => {
    const body = EvalTokenSchema.parse(req.body);
    res.status(201).json(await service.createEvalToken(body));
  });

  app.get('/api/profile', requireAuth, (req, res) => {
    res.json(service.getProfile(req.user!));
  });

  app.patch('/api/profile', requireAuth, async (req, res) => {
    const body = ProfilePatchSchema.parse(req.body);
    res.json(await service.updateProfile(req.user!, body));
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
    res.status(201).json(await service.addToCart(req.user!, body.dish_id, body.quantity));
  });

  app.patch('/api/cart/items/:dishId', requireAuth, async (req, res) => {
    const body = UpdateCartSchema.parse(req.body);
    res.json(await service.updateCartItem(req.user!, String(req.params.dishId), body.quantity));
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

  app.post('/api/orders', requireAuth, async (req, res) => {
    const body = PlaceOrderSchema.parse(req.body);
    const headerKey = req.headers['idempotency-key'];
    const idemKey =
      (typeof headerKey === 'string' && headerKey.trim()) || body.idempotency_key || undefined;
    const order = await service.placeOrder(req.user!, body.confirmation_id, idemKey);
    res.status(order.replayed ? 200 : 201).json(order);
  });

  app.get('/api/orders', requireAuth, async (req, res) => {
    res.json({ orders: await service.listOrders(req.user!) });
  });

  app.get('/api/orders/:id', requireAuth, async (req, res) => {
    res.json(await service.trackOrder(req.user!, String(req.params.id)));
  });

  app.post('/api/orders/:id/cancel', requireAuth, async (req, res) => {
    res.json(await service.cancelOrder(req.user!, String(req.params.id)));
  });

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