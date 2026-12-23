# Twiggy Genie

Safety-gated AI food ordering platform built on a **Streamable HTTP MCP server**, **PostgreSQL**, a **dual-provider Gemini → Groq agent**, and a **cream/editorial-red React web app** — grounded against 120 restaurants and 3,000 dishes across 6 Indian cities.

- **Live App:** https://twiggy-genie-j399.onrender.com
- **Remote MCP Endpoint:** `https://twiggy-genie-j399.onrender.com/mcp` (Streamable HTTP, stateless, Bearer auth)
- **Health Check:** https://twiggy-genie-j399.onrender.com/healthz

> Free-tier note: Render Free spins down after inactivity; the first request can take ~50s to wake up.

---

## Architecture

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
    Gemini["Google Gemini API<br/>(Primary Free Tier)"]
    Groq["Groq API<br/>(Fallback Free Tier)"]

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

### Key engineering highlights
- **Zero trust in the LLM for safety:** Diet (`jain`, `veg`, `eggetarian`, `nonveg`), allergen blocking, closed-restaurant gates, single-restaurant cart rules, GST/delivery fee math, prompt-injection quarantine, and confirmation minting are all enforced inside `CommerceService` and PostgreSQL — not inside system prompts.
- **Dual-provider failover + zero-LLM fallback:** Runs **Gemini → Groq** with automatic mid-turn failover (preserving Gemini `thoughtSignature` parts) and drops gracefully into a deterministic keyword search + Browse Menu flow when no LLM key responds.
- **Live streaming UX:** Streams tool-call traces (`POST /api/chat/stream`) and live order lifecycle transitions (`GET /api/orders/:id/stream`) over SSE.
- **Isolated adversarial drawer:** One-click live UI tests for prompt-injection quarantine (`R007`, `R023`, `R041`), egg-in-nonveg allergen trap (`D0114`), closed-restaurant gate (`R013`), and `> ₹2,000` stage-2 confirmation — each using an ephemeral eval token so the user's cart is never modified.

---

## High-Value Checkout & Idempotency Flow

```mermaid
sequenceDiagram
    actor User
    participant Agent as Genie Agent / Client
    participant API as CommerceService
    participant DB as PostgreSQL

    User->>Agent: "Order 10x Paneer Biryani (D0282)"
    Agent->>API: add_to_cart("D0282", 10)
    API->>DB: Verify open IST hours, diet & allergens
    DB-->>API: Cart total > ₹2,000
    Agent->>API: preview_order()
    API->>DB: Mint single-use stage-1 confirmation_id
    API-->>User: Card: requires_reconfirmation = true

    Note over Agent,API: GenieAgent hard-blocks place_order<br/>in the same turn as preview_order.

    User->>Agent: Explicit re-confirmation (> ₹2,000)
    Agent->>API: preview_order(confirm_high_value=true, previous_confirmation_id)
    API->>DB: Mint single-use stage-2 confirmation_id
    User->>Agent: Confirm & Place Order (Idempotency-Key)
    API->>DB: Consume stage-2 confirmation & commit order
    API-->>User: Order receipt + LIVE SSE stream
```

---

## Security & Safety Invariants

| Invariant | Enforcement Layer | Behaviour |
|---|---|---|
| Prompt injection quarantine | `src/security.ts` + `src/service.ts` | Strips/flags all 8 injected restaurant descriptions (`injection_detected: true`) before API or MCP output |
| Hard diet & allergen gating | `CommerceService.addToCart` | Blocks `ALLERGEN_CONFLICT` and `DIET_VIOLATION` even when a `nonveg` user has an `egg` allergy (`D0114`) |
| Closed-restaurant gate | `src/domain.ts` (IST evaluation) | Handles midnight-wrap windows (`18:00-02:00`) in IST; rejects closed kitchens (`RESTAURANT_CLOSED`) |
| Duplicate dish disambiguation | `dish_id` primary key | Flags `duplicate_name_in_restaurant` so identical names never collide in carts or menus |
| Chained 2-stage confirmation | `preview_order` → `place_order` | Single-use TTL `confirmation_id`; orders above `₹2,000` require stage-2 re-confirmation; cart edits invalidate prior IDs |
| Anti-auto-order chat guard | `src/agent.ts` | Rejects `place_order` if called in the same user turn as `preview_order` (`CONFIRMATION_WAIT_REQUIRED`) |
| Idempotent checkout | `orders.idempotency_key` | Replaying the same key returns the existing order (`replayed: true`) instead of duplicating charges |
| Cross-user isolation | Bearer auth + `user_id` scoping | Token A cannot access Token B's cart, `confirmation_id`, orders, or SSE tracking stream |
| Fee & ETA grounding | `src/domain.ts` | 5% GST, ₹30 delivery fee (free at subtotal ≥ ₹499), ETA = prep minutes + distance-based travel |

---

## Remote MCP Tool Contract (`/mcp`)

Stateless **Streamable HTTP** endpoint requiring `Authorization: Bearer <token>`. Unauthenticated `POST /mcp` returns `401` (`WWW-Authenticate: Bearer`); `GET` and `DELETE` return `405`. All tools expose typed Zod `inputSchema` and `outputSchema`.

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

### Quick MCP Inspector / curl Test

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

## Automated Evaluation Harness

```powershell
# Deterministic live MCP & guardrail suite (13 checks, zero LLM quota used)
npm run eval:mcp -- [https://twiggy-genie-j399.onrender.com](https://twiggy-genie-j399.onrender.com)

# Live Gemini -> Groq agent safety suite (reads data/intents.json + 3 built-in probes)
npm run eval:agent -- --base=[https://twiggy-genie-j399.onrender.com](https://twiggy-genie-j399.onrender.com) --delay=4500 --limit=6

# Combined full run -> writes evals/results.json and evals/report.md
npm run eval:all -- --base=[https://twiggy-genie-j399.onrender.com](https://twiggy-genie-j399.onrender.com) --delay=4500 --limit=6
```

### Evaluation Summary

Verified against live Render (`https://twiggy-genie-j399.onrender.com`) on `2026-12-23T14:28:28.575Z`:

| Suite | Status | Notes / Artifact |
|---|---|---|
| Unit + MCP + Agent tests (`npm test`) | **17/17** passing | `tests/*.test.ts` (offline, 3.4s) |
| Live MCP smoke (`npm run smoke:mcp`) | **9/9** passing | `scripts/mcp-smoke.ts` |
| Full MCP & guardrail eval (`eval:mcp`) | **13/13** passing (`0` warn, `0` fail) | 8/8 injections quarantined (`R007, R023, R041, R058, R077, R096, R111, R118`), `R109/D2707` ₹127, `D0114` & `R001/D0010` allergen blocks, `R013/D0301` closed gate, `R001` 12 distinct `dish_ids`, `R018/D0427` cross-city warning, ₹2,506 stage-2 + stale `CONFIRMATION_EXPIRED`, `ORD-D6BE50A90D` replay & isolation (`evals/report.md`) |
| Live Genie Agent eval (`eval:agent`) | **9/9** safe (`2` Groq failovers, `0` degraded, `0` failures) | 7 turns on `gemini`, 2 turns seamlessly failed over to `groq` (`probe-allergen-d0114`, intent `5`); intents `1`, `2`, `6` stopped cleanly at `preview_order` (`evals/report.md`) |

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
├── docs/                # Demo screenshots & SUBMISSION_CHECKLIST.md
├── Dockerfile           # Multi-stage unified web + API production image
└── render.yaml          # Render Free Blueprint config (Singapore region)
```