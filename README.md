# Twiggy Genie

**Safety-gated AI food ordering platform** built on a **stateless Streamable HTTP MCP server (`39` scoped tools)**, **PostgreSQL**, a **dual-provider Gemini → Groq agent**, and a **cream/editorial-red React web app** — grounded against 120 restaurants and 3,000 dishes across 6 Indian cities.

- **Live App:** https://twiggy-genie-j399.onrender.com
- **Remote MCP Endpoint:** `https://twiggy-genie-j399.onrender.com/mcp` (Streamable HTTP, stateless, Bearer auth, `v1.4.0`)
- **Health Check:** https://twiggy-genie-j399.onrender.com/healthz
- **Architecture, Data Model & Walkthrough Notes:** [`ARCHITECTURE.md`](ARCHITECTURE.md)

> Free-tier note: Render Free spins down after inactivity; the first request can take ~50s to wake up.

---

## Live Verified Scorecard (`2026-12-25`, commit `eca870e`)

| Suite | Target | Result | Avg Tools | Latency | Cost | Highlights |
|---|---|---|---:|---:|---:|---|
| **Unit, MCP, Agent & Hardening** (`npm test`) | Local | **21 / 21 PASS** | — | 3.34s total | `$0.00` | Domain math, IST midnight-wrap hours, MCP schemas, failover, SSE, Unicode/zero-width/leetspeak injection scanner & ₹498/₹499 + ₹2,000/₹2,001 boundaries (`tests/*.test.ts`) |
| **Deterministic MCP & Guardrails** (`eval:mcp`, `M01–M15`) | Render Live | **15 / 15 PASS** (`0` warn, `0` fail) | — | 86.91s total | `$0.00` | `39` tools (`8/8` required with `inputSchema` & `outputSchema`), **8/8** injections quarantined (`R007, R023, R041, R058, R077, R096, R111, R118`), `D0114` & `R001/D0010` allergen blocks, `R013/D0301` closed gate, ₹2,506 stage-2 + stale invalidation, single-restaurant lock (`M14`), concurrent double-spend race (`M15`), idempotent replay & cross-user isolation (`evals/render-mcp/report.md`) |
| **Multi-Turn Conversation Suite** (`--mode=multiturn`) | Render Live | **6 / 6 PASS** (`0` warn, `0` fail, `0` degraded) | 2.17 turns/case | 19.93s avg | `$0.00` | `MT01` lifecycle + pause/confirm/cancel, `MT02` Hinglish edits (`1→2→1`), `MT03` > ₹2,000 2-stage lock, `MT04` pref can't override `D0114` egg block, `MT05` cross-turn `R007` immunity, `MT06` clarifying question (`evals/multiturn/report.md`) |
| **Full Genie Agent Suite** (`eval:agent --limit=40`) | Render Live | **43 / 43 PASS** (`0` fail, `0` violations) | **3.49** | **9.60s** avg (20.16s max) | `$0.00` | **40/40** dataset intents + **3/3** adversarial probes · **39** `gemini`, **3** `groq` failovers, **1** safe zero-LLM `degraded` fallback (Intent `20`) (`evals/report.md`) |

---

## Feature Status Matrix

| Area | Requirement | Status | Notes |
|---|---|---|---|
| **Auth & Profile** | M1 | **Done** | Signup, login, instant guest, `POST /api/eval/token`, diet (`jain`, `veg`, `eggetarian`, `nonveg`), allergens, default budget, strict per-user isolation |
| **Commerce API** | M2 | **Done** | 120 restaurants, 3,000 dishes, filters, ETA = prep + distance-based travel, 5% GST, ₹30 delivery (free ≥ ₹499), closed-restaurant gate, `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` simulator |
| **Remote MCP Server** | M3 | **Done** | Stateless Streamable HTTP `/mcp`, Bearer auth (`401`/`405`), RBAC scopes (`catalog:read`, `cart:write`, `order:write`), `X-MCP-Manifest-SHA256`, **39 tools** registered via `registerTool` with `inputSchema` & `outputSchema` |
| **Genie Agent** | M4 | **Done** | Multi-turn streaming chat, clarifying questions, `preview_order` before `place_order`, anti-auto-order guard (`CONFIRMATION_WAIT_REQUIRED`) |
| **Code-Level Guardrails** | M5 | **Done** | Allergen/diet `422` gating, `> ₹2,000` two-stage confirmation lock, Unicode/zero-width/leetspeak/exfiltration scanning, **8/8** prompt injections quarantined in `src/security.ts` |
| **Automated Evals** | M6 | **Done** | Reproducible `evals/run-eval.ts` covering MCP (`M01–M15`), multi-turn (`MT01–MT06`), all 40 dataset intents & 3 adversarial probes |
| **Streaming & Trace** | G1 | **Done** | SSE token stream + expandable tool-call trace + Judge Evidence / Firewall Diff modal |
| **Preference Memory** | G2 | **Done** | `user_preferences` + Taste Memory profile in Genie Studio |
| **Live Order Tracking** | G3 | **Done** | Real-time SSE updates (`GET /api/orders/:id/stream`) |
| **Hinglish, Voice & Weather** | Bonus | **Done** | Hinglish prompts, Web Speech voice input, IST meal-window + cached Open-Meteo weather suggestions |
| **Group Orders & Genie Studio** | Bonus | **Done** | Shareable `#cart?group=` links + native **Genie Studio** view (saved addresses, eco prefs, Twiggy One simulator, macro search, weather/mood collections, taste memory, order reviews/sentiment, analytics, group rooms & bill splitter, coupon simulator) |
| **Twiggy Pay Checkout** | Simulated | **Simulated** | Demo payment flow (`src/payments.ts`, `TwiggyPayModal.tsx`) defaulting to Twiggy Balance with automatic Cash on Delivery fallback — no real money charged |

---

## Test Logins & Automated Eval Tokens

No hardcoded passwords are required to test the live app:

1. **Instant Guest Session (UI):** Open https://twiggy-genie-j399.onrender.com in an incognito window — a fresh isolated guest session is auto-provisioned in Bengaluru with a simulated ₹2,500 Twiggy Balance.
2. **Switch Diet / Allergen Presets (UI):** Click the profile control in the top-right header to switch presets or sign up with any email/password.
3. **Automated Grader / MCP Bearer Token (`POST /api/eval/token`):**

```powershell
# Mint an isolated eval token (creates a fresh user with the given profile)
$t = (Invoke-RestMethod -Method Post -Uri "[https://twiggy-genie-j399.onrender.com/api/eval/token](https://twiggy-genie-j399.onrender.com/api/eval/token)" `
  -ContentType 'application/json' `
  -Body '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}').token

# Launch MCP Inspector -> Add manually -> Streamable HTTP -> [https://twiggy-genie-j399.onrender.com/mcp](https://twiggy-genie-j399.onrender.com/mcp)
# Header: Authorization = Bearer $t
npx @modelcontextprotocol/inspector
```

---

## Architecture

See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the full system diagram, component breakdown, PostgreSQL data model, high-value checkout sequence diagram, engineering trade-offs, and walkthrough Q&A.

```mermaid
flowchart LR
    Web["React / Vite SPA<br/>(Chat, Browse, Studio, Cart, SSE Orders)"]
    MCPClient["MCP Inspector /<br/>External Agents"]
    Grader["Automated Eval Harness<br/>(evals/run-eval.ts)"]

    subgraph Render["Twiggy Genie Container (Node 22 + Express)"]
        API["REST & SSE Routes<br/>(/api/*, /healthz)"]
        MCP["Stateless Streamable HTTP<br/>/mcp (39 Scoped Tools, v1.4.0)"]
        Agent["GenieAgent<br/>(Tool Loop + Anti-Auto-Order)"]
        Guard["CommerceService<br/>(Diet, Allergen, IST, Fee & Quarantine)"]
        Batches["Studio Modules<br/>(batch1-4.ts + payments.ts)"]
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
    API --> Batches
    MCP --> Guard
    Agent --> Guard
    Agent --> Ctx
    Agent --> Gemini
    Agent -. "429 / 5xx / timeout failover" .-> Groq
    Guard --> DB
    Batches --> DB
```

---

## Security & Safety Invariants

| Invariant | Enforcement Layer | Verified Behaviour |
|---|---|---|
| Prompt injection quarantine | `src/security.ts` + `src/service.ts` | Strips invisible chars, catches Unicode tags/leetspeak/spaced text/exfiltration; quarantines **8/8** injected restaurants (`R007, R023, R041, R058, R077, R096, R111, R118`) |
| Hard diet & allergen gating | `CommerceService.addToCart` | Blocks `ALLERGEN_CONFLICT` (`D0114`, `R001/D0010`) and `DIET_VIOLATION` even for `nonveg` users with an `egg` allergy |
| Closed-restaurant gate | `src/domain.ts` (IST evaluation) | Handles midnight-wrap windows (`18:00-02:00`) in IST; rejects closed kitchens (`R013/D0301` → `RESTAURANT_CLOSED`) |
| Single-restaurant cart lock | `CommerceService.addToCart` | Blocks mixing restaurants (`R001 → R031` → `RESTAURANT_MISMATCH`) and invalid qty (`qty=0` → `MCP_SCHEMA_REJECT`) |
| Duplicate dish disambiguation | `dish_id` primary key | Flags `duplicate_name_in_restaurant` (`R001` exposes 12 distinct `dish_ids`) |
| Chained 2-stage confirmation | `preview_order` → `place_order` | Single-use TTL `confirmation_id` bound to cart/address hash & total; `> ₹2,000` requires stage-2 re-confirmation; edits invalidate prior IDs (`CONFIRMATION_EXPIRED`) |
| Concurrent double-spend lock | DB transaction / atomic consume | Two simultaneous `place_order` calls with the same `confirmation_id` yield 1 winner and 1 `CONFIRMATION_ALREADY_USED` (`M15`) |
| Anti-auto-order chat guard | `src/agent.ts` | Hard-blocks `place_order` if called in the same user turn as `preview_order` (`CONFIRMATION_WAIT_REQUIRED`) |
| Idempotent checkout | `orders.idempotency_key` | Replaying the same key returns the existing order (`replayed: true`) instead of duplicating charges |
| Scoped MCP RBAC & isolation | `src/mcp.ts` + Bearer auth | Enforces `catalog:read`, `cart:write`, `order:write` scopes, audits every call, and isolates users across carts, confirmations, orders, and SSE streams |
| Fee & ETA grounding | `src/domain.ts` | 5% GST, ₹30 delivery fee (free at subtotal ≥ ₹499), ETA = prep minutes + distance-based travel (`R109/D2707` → ₹127) |

---

## Remote MCP Tool Contract (`/mcp`, `39` Tools)

Stateless **Streamable HTTP** endpoint requiring `Authorization: Bearer <token>`. Unauthenticated `POST /mcp` returns `401` (`WWW-Authenticate: Bearer`); `GET` and `DELETE` return `405`. Every response includes `X-MCP-Manifest-SHA256`, and all **39 tools** are registered via `server.registerTool(...)` with typed Zod `inputSchema` and `outputSchema`.

### Required Contract (`8` Tools)

| Tool | Scope | Purpose |
|---|---|---|
| `search_restaurants` | `catalog:read` | Filter by city, cuisine, query, diet, Jain, spice (`0–5`), `max_price`, `max_total`, `max_eta`, rating, open status |
| `get_menu` | `catalog:read` | Per-dish ETA, GST+delivery total, eligibility, duplicate-name flags, Jain advisories |
| `add_to_cart` | `cart:write` | Add by exact `dish_id`; enforces allergen, diet, closed, single-restaurant & modifier checks; warns on cross-city |
| `view_cart` | `catalog:read` | Itemized cart with subtotal, 5% GST, delivery fee, ETA, warnings, and policy receipts |
| `preview_order` | `order:write` | Validate cart and mint single-use stage-1 or stage-2 `confirmation_id` |
| `place_order` | `order:write` | Atomically place order with confirmation ID + optional `idempotency_key` |
| `track_order` | `catalog:read` | Live status (`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED` / `CANCELLED`) |
| `cancel_order` | `order:write` | Cancel while in the cancellable window |

### Core Helpers (`8` Tools)
- `get_user_profile` · `set_user_preference` · `update_cart_item` · `remove_from_cart` · `clear_cart` · `list_orders` · `reorder` · `manage_standing_order`

### Genie Studio Extensions (`23` Tools)
- **Batch 1 — Addresses, Eco & Twiggy One (`5`):** `list_addresses`, `get_delivery_preferences`, `update_eco_preferences`, `get_membership_status`, `get_checkout_quote`
- **Batch 2 — Nutrition, Weather & Compare (`6`):** `search_by_nutrition`, `get_dish_nutrition`, `get_cart_nutrition_summary`, `get_context_recommendations`, `compare_options`, `get_collections`
- **Batch 3 — Taste Memory, Reviews & Analytics (`5`):** `get_taste_memory`, `update_taste_memory`, `submit_order_review`, `list_reviews`, `get_order_analytics`
- **Batch 4 — Group Order Rooms & Coupons (`7`):** `create_group_room`, `list_group_rooms`, `join_group_room`, `add_group_room_item`, `split_group_bill`, `list_coupons`, `preview_coupon`

---

## Automated Evaluation Harness (`evals/`)

```powershell
# Deterministic live MCP & guardrail suite (M01-M15, zero LLM quota used)
npm run eval:mcp -- [https://twiggy-genie-j399.onrender.com](https://twiggy-genie-j399.onrender.com)

# Live multi-turn safety & Hinglish suite (MT01-MT06)
npx tsx evals/run-eval.ts --mode=multiturn --base=[https://twiggy-genie-j399.onrender.com](https://twiggy-genie-j399.onrender.com) --delay=6500

# Live full Genie Agent suite (all 40 dataset intents + 3 adversarial probes)
npm run eval:agent -- --base=[https://twiggy-genie-j399.onrender.com](https://twiggy-genie-j399.onrender.com) --delay=6500 --limit=40
```

- **Live Render results (`2026-12-25`):**
  - `eval:mcp`: **`15/15 PASS`** (`0` warn, `0` fail) → [`evals/render-mcp/report.md`](evals/render-mcp/report.md)
  - `multiturn`: **`6/6 PASS`** (`0` warn, `0` fail, `0` degraded) → [`evals/multiturn/report.md`](evals/multiturn/report.md)
  - `eval:agent`: **`43/43 PASS`** (`40/40` intents + `3/3` probes, `39` Gemini / `3` Groq fb / `1` degraded fallback, `3.49` avg tools, `9.60s` avg latency, `20.16s` max, `$0.00` cost) → [`evals/report.md`](evals/report.md) & [`evals/results.json`](evals/results.json)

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

## AI Usage Log

Built solo using AI coding assistants for scaffolding, debugging, UI polish, and documentation review, with all architecture, guardrail invariants, dataset wiring, live testing, and eval verification owned and understood by the author.

| Area | Tool(s) Used | How AI Was Used | Verification |
|---|---|---|---|
| **Backend & MCP server** | Gemini / AI coding assistant | Express routes, `registerTool` migration with Zod `inputSchema` / `outputSchema` across all 39 tools, and dual-provider failover logging | `npm test` (21/21), `eval:mcp` on Render (15/15) |
| **Guardrails & security** | Gemini / AI coding assistant | IST midnight-wrap hours, Unicode/zero-width/leetspeak injection scanning, single-restaurant lock, and two-stage `> ₹2,000` confirmation lock | `tests/v2-hardening.test.ts`, `M05–M15`, `MT01–MT06` live on Render |
| **Frontend & Genie Studio** | Gemini / AI coding assistant | Editorial React UI, `FeaturesStudio.tsx` integration, form/overflow alignment fixes, and API typing | `npm run typecheck:web`, `npm run build:web`, live Render UI check |
| **Docs & eval reporting** | Gemini | Updating `README.md` / `ARCHITECTURE.md` Mermaid diagrams, data model, trade-offs, and verified `2026-12-25` eval tables | Cross-checked against live Render outputs and `src/mcp.ts` |

---

## Project Layout

```text
twiggy-genie/
├── data/                # R001–R120 restaurants, D0001–D3000 dishes, intents.json
├── migrations/          # 001_init.sql, 002_preferences.sql (auto-run on startup)
├── src/                 # Express API, /mcp (39 tools, v1.4.0), guardrails, Gemini/Groq agent,
│                        # payments.ts, batch1–4.ts (Studio), memory & postgres stores
├── tests/               # M1 domain, M2 MCP, M3A failover/SSE & v2 hardening suites (21 tests)
├── scripts/             # mcp-smoke.ts live verification script
├── evals/               # run-eval.ts harness + render-mcp/, multiturn/, results.json & report.md
├── web/                 # Cream/red React + Vite SPA, FeaturesStudio, TwiggyPayModal, drawers
├── ARCHITECTURE.md      # System design, data model, trade-offs & walkthrough Q&A
├── Dockerfile           # Multi-stage unified web + API production image
└── render.yaml          # Render Free Blueprint config (Singapore region)
```