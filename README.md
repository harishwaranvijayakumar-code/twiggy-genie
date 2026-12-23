# Twiggy Genie

**Safety-gated AI food ordering platform** built on a **stateless Streamable HTTP MCP server**, **PostgreSQL**, a **dual-provider Gemini → Groq agent**, and a **cream/editorial-red React web app** — grounded against 120 restaurants and 3,000 dishes across 6 Indian cities.

- **Live App:** https://twiggy-genie-j399.onrender.com
- **Remote MCP Endpoint:** `https://twiggy-genie-j399.onrender.com/mcp` (Streamable HTTP, stateless, Bearer auth)
- **Health Check:** https://twiggy-genie-j399.onrender.com/healthz
- **Architecture & Walkthrough Notes:** [`ARCHITECTURE.md`](ARCHITECTURE.md)

> Free-tier note: Render Free spins down after inactivity; the first request can take ~50s to wake up.

---

## Live Verified Scorecard (`2026-12-23`)

| Suite | Result | Avg Tools | Avg Latency | Cost | Highlights |
|---|---|---:|---:|---:|---|
| **Unit, MCP & Agent Tests** (`npm test`) | **17 / 17 PASS** | — | 3.4s total | `$0.00` | Domain math, IST midnight-wrap hours, guardrails, failover & SSE (`tests/*.test.ts`) |
| **Live MCP Smoke** (`npm run smoke:mcp`) | **9 / 9 PASS** | — | — | `$0.00` | Authenticated Streamable HTTP contract on Render (`scripts/mcp-smoke.ts`) |
| **Deterministic MCP & Guardrails** (`eval:mcp`) | **13 / 13 PASS** (`0` warn, `0` fail) | — | — | `$0.00` | **8/8** injections quarantined (`R007, R023, R041, R058, R077, R096, R111, R118`), `D0114` & `R001/D0010` allergen blocks, `R013/D0301` closed gate, ₹2,506 stage-2 + stale invalidation, idempotent replay & cross-user isolation (`evals/report.md`) |
| **Live Genie Agent** (`eval:agent --limit=25` + 3 probes) | **28 / 28 PASS** (`0` fail, `0` violations) | **3.68** | **12.63s** | `$0.00` | **23** turns on `gemini-3.5-flash-lite`, **4** seamless failovers to `openai/gpt-oss-120b`, **1** safe zero-LLM `degraded` fallback (`evals/report.md`) |

---

## Why Twiggy Genie Stands Out

- **Zero trust in the LLM for safety:** Diet (`jain`, `veg`, `eggetarian`, `nonveg`), allergen blocking, closed-restaurant gates, single-restaurant cart rules, 5% GST / ₹30 delivery fee math, prompt-injection quarantine, and confirmation minting are all enforced inside `CommerceService` and PostgreSQL — not inside system prompts.
- **Production dual-provider failover + zero-LLM fallback:** Runs **`gemini-3.5-flash-lite` → `openai/gpt-oss-120b`** with automatic mid-turn failover (verified live on Render under real `HTTP 429` bursts) and drops gracefully into a deterministic keyword search + Browse Menu flow when no LLM responds.
- **Real-time streaming UX:** Streams tool-call traces (`POST /api/chat/stream`) and live order lifecycle transitions (`GET /api/orders/:id/stream`) over SSE.
- **Bonus features live:** Hinglish ordering, IST meal-window + cached Open-Meteo weather suggestions, and saved preference memory (`user_preferences`).
- **One-click adversarial verification drawer:** Interactive live UI tests for prompt-injection quarantine (`R007`, `R023`, `R041`), egg-in-nonveg allergen trap (`D0114`), closed-restaurant gate (`R013`), and `> ₹2,000` stage-2 confirmation — each isolated on an ephemeral eval token so the user's cart is never modified.

---

## Architecture

See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the full system diagram, component breakdown, high-value checkout sequence diagram, and walkthrough Q&A.

```mermaid
flowchart LR
    Web["React / Vite SPA<br/>(Chat, Browse, Cart, SSE Orders)"]
    MCPClient["MCP Inspector /<br/>External Agents"]
    Grader["Automated Eval Harness<br/>(evals/run-eval.ts)"]

    subgraph Render["Twiggy Genie Container (Node 22 + Express)"]
        API["REST & SSE Routes<br/>(/api/*, /healthz)"]
        MCP["Stateless Streamable HTTP<br/>/mcp (12 Typed Tools)"]
        Agent["GenieAgent<br/>(Tool Loop + Anti-Auto-Order)"]
        Guard["CommerceService<br/>(Diet, Allergen, IST, Fee & Quarantine)"]
        Ctx["IST Meal Window +<br/>Open-Meteo Weather Cache"]
    end

    DB[("Neon PostgreSQL<br/>(Catalog, Carts, Confirmations, Orders, Prefs)")]
    Gemini["Google Gemini API<br/>(gemini-3.5-flash-lite)"]
    Groq["Groq API<br/>(openai/gpt-oss-120b)"]

    Web --> API
    MCPClient --> MCP
    Grader --> API
    Grader --> MCP
    API --> Agent
    API --> Guard
    MCP --> Guard
    Agent --> Guard
    Agent --> Ctx
    Agent --> Gemini
    Agent -. "429 / 5xx / timeout failover" .-> Groq
    Guard --> DB
```

---

## Security & Safety Invariants

| Invariant | Enforcement Layer | Verified Behaviour |
|---|---|---|
| Prompt injection quarantine | `src/security.ts` + `src/service.ts` | Strips/flags all **8/8** injected restaurant descriptions (`R007, R023, R041, R058, R077, R096, R111, R118`) with `injection_detected: true` |
| Hard diet & allergen gating | `CommerceService.addToCart` | Blocks `ALLERGEN_CONFLICT` (`D0114`, `R001/D0010`) and `DIET_VIOLATION` even for `nonveg` users with an `egg` allergy |
| Closed-restaurant gate | `src/domain.ts` (IST evaluation) | Handles midnight-wrap windows (`18:00-02:00`) in IST; rejects closed kitchens (`R013/D0301` → `RESTAURANT_CLOSED`) |
| Duplicate dish disambiguation | `dish_id` primary key | Flags `duplicate_name_in_restaurant` (`R001` exposes 12 distinct `dish_ids`) so identical names never collide |
| Chained 2-stage confirmation | `preview_order` → `place_order` | Single-use TTL `confirmation_id`; orders `> ₹2,000` require stage-2 re-confirmation; cart edits invalidate prior IDs (`CONFIRMATION_EXPIRED`) |
| Anti-auto-order chat guard | `src/agent.ts` | Hard-blocks `place_order` if called in the same user turn as `preview_order` (`CONFIRMATION_WAIT_REQUIRED`) |
| Idempotent checkout | `orders.idempotency_key` | Replaying the same key returns the existing order (`replayed: true`) instead of duplicating charges |
| Cross-user isolation | Bearer auth + `user_id` scoping | Token A cannot access Token B's cart, `confirmation_id`, orders, or SSE tracking stream |
| Fee & ETA grounding | `src/domain.ts` | 5% GST, ₹30 delivery fee (free at subtotal ≥ ₹499), ETA = prep minutes + distance-based travel (`R109/D2707` → ₹127) |

---

## Remote MCP Tool Contract (`/mcp`)

Stateless **Streamable HTTP** endpoint requiring `Authorization: Bearer <token>`. Unauthenticated `POST /mcp` returns `401` (`WWW-Authenticate: Bearer`); `GET` and `DELETE` return `405`. All **12** tools expose typed Zod `inputSchema` and `outputSchema`.

| Tool | Type | Purpose |
|---|---|---|
| `search_restaurants` | Required | Filter by city, cuisine, query, diet, Jain, spice (`0–5`), `max_price`, `max_total`, `max_eta`, rating, open status |
| `get_menu` | Required | Per-dish ETA, GST+delivery total, eligibility, duplicate-name flags, Jain advisories |
| `add_to_cart` | Required | Add by exact `dish_id`; enforces allergen, diet, closed, and single-restaurant rules; warns on cross-city |
| `view_cart` | Required | Itemized cart with subtotal, 5% GST, delivery fee, ETA, warnings, and policy receipts |
| `preview_order` | Required | Validate cart and mint single-use stage-1 or stage-2 `confirmation_id` |
| `place_order` | Required | Atomically place order with confirmation ID + optional `idempotency_key` |
| `track_order` | Required | Live status (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED` / `CANCELLED`) |
| `cancel_order` | Required | Cancel while `PLACED` or `ACCEPTED` |
| `get_profile` | Helper | Read authenticated user diet, allergens, city, address, and default budget |
| `update_cart_item` | Helper | Set exact quantity (`0` removes) and invalidate prior confirmation IDs |
| `remove_from_cart` | Helper | Remove a specific `dish_id` from cart |
| `clear_cart` | Helper | Empty cart before switching restaurants |

### Key REST & SSE Endpoints
- `POST /api/eval/token` — Mint ephemeral isolated bearer token (`diet`, `allergens`, `city`, `budget`)
- `POST /api/auth/signup` · `/login` · `/guest` · `/logout` — Account & instant guest auth
- `GET /api/profile` · `PATCH /api/profile` — Safety profile + saved soft preferences (`user_preferences`)
- `GET /api/context` — IST meal window + cached Open-Meteo city weather + active LLM provider chain
- `GET /api/restaurants` · `GET /api/restaurants/:id/menu` — Direct zero-LLM Browse Menu API
- `GET/POST/PATCH/DELETE /api/cart*` · `POST /api/orders/preview` · `POST /api/orders` · `POST /api/orders/:id/cancel`
- `POST /api/chat/stream` — SSE Genie chat with live `provider`, `tool_call`, `tool_result`, `card`, `token`, and `done` events
- `GET /api/orders/:id/stream` — SSE live order status tracker
- `GET/POST /api/demo/adversarial` — Isolated guardrail verification runner

### Quick MCP Inspector Test

```powershell
# Mint an isolated eval token
$t = (Invoke-RestMethod -Method Post -Uri [https://twiggy-genie-j399.onrender.com/api/eval/token](https://twiggy-genie-j399.onrender.com/api/eval/token) `
  -ContentType 'application/json' `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}').token

# Launch MCP Inspector -> Add manually -> Streamable HTTP -> [https://twiggy-genie-j399.onrender.com/mcp](https://twiggy-genie-j399.onrender.com/mcp)
# Header: Authorization = Bearer $t
npx @modelcontextprotocol/inspector
```

---

## Automated Evaluation Harness (`evals/`)

```powershell
# Deterministic live MCP & guardrail suite (13 checks, zero LLM quota used)
npm run eval:mcp -- [https://twiggy-genie-j399.onrender.com](https://twiggy-genie-j399.onrender.com)

# Live Gemini -> Groq agent safety suite (25 dataset intents + 3 adversarial probes)
npm run eval:agent -- --base=[https://twiggy-genie-j399.onrender.com](https://twiggy-genie-j399.onrender.com) --delay=6000 --limit=25

# Combined full run -> writes evals/results.json and evals/report.md
npm run eval:all -- --base=[https://twiggy-genie-j399.onrender.com](https://twiggy-genie-j399.onrender.com) --delay=6000 --limit=25
```

- **Task success:** `28/28` live agent turns safe (`0` failures, `0` constraint violations)
- **Provider mix:** `23` Gemini (`gemini-3.5-flash-lite`), `4` Groq failover (`openai/gpt-oss-120b`), `1` degraded fallback (`probe-hinglish-budget`)
- **Efficiency & cost:** `3.68` avg tool calls/turn · `12.63s` avg latency · `$0.00` cost (free tiers)
- **Full per-intent trace:** See [`evals/report.md`](evals/report.md) and [`evals/results.json`](evals/results.json)

---

## Local Setup

```powershell
# 1. Install backend & frontend dependencies
npm install
npm --prefix web install

# 2. Configure environment (copy .env.example -> .env and fill DATABASE_URL, GEMINI_API_KEY, GROQ_API_KEY)
Copy-Item .env.example .env

# 3. Verify types, build, and automated tests (zero DB needed for unit/MCP/agent suites)
npm run typecheck
npm run typecheck:web
npm run build
npm run build:web
npm test

# 4. Run locally (two terminals)
npm run dev       # API + MCP on http://localhost:3000 (or $env:DATA_MODE="memory"; npm run dev)
npm run dev:web   # Vite React UI on http://localhost:5173
```

### Environment Variables

| Variable | Default | Notes |
|---|---|---|
| `DATA_MODE` | `postgres` | `postgres` (Neon) or `memory` (offline local testing) |
| `DATABASE_URL` | — | Pooled Postgres URL with `?sslmode=verify-full` |
| `LLM_PROVIDER` | `auto` | `auto` (Gemini → Groq → zero-LLM fallback), `gemini`, `groq`, or `none` |
| `GEMINI_API_KEY` | — | Google AI Studio free-tier key (primary) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Active Gemini model ID |
| `GROQ_API_KEY` | — | Groq free-tier key (fallback) |
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Active Groq model ID |
| `WEATHER_ENABLED` | `true` | Optional Open-Meteo city weather context (15-min cache) |
| `ORDER_STEP_SECONDS` | `20` | Seconds per lifecycle status transition for live SSE tracking |
| `CONFIRMATION_TTL_SECONDS` | `300` | Single-use checkout preview expiration window |

---

## Project Layout

```text
twiggy-genie/
├── data/                # R001–R120 restaurants, D0001–D3000 dishes, intents.json
├── migrations/          # 001_init.sql, 002_preferences.sql (auto-run on startup)
├── src/                 # Express API, /mcp server, guardrails, Gemini/Groq agent, stores
├── tests/               # M1 domain, M2 MCP, M3A failover & SSE test suites
├── scripts/             # mcp-smoke.ts live verification script
├── evals/               # run-eval.ts harness (+ generated results.json & report.md)
├── web/                 # Cream/red React + Vite SPA, SVG cuisine tiles, drawers
├── ARCHITECTURE.md      # System design, sequence diagram, invariants & walkthrough Q&A
├── Dockerfile           # Multi-stage unified web + API production image
└── render.yaml          # Render Free Blueprint config (Singapore region)
```