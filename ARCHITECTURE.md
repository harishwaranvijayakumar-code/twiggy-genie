# Twiggy Genie — Architecture & Design Notes

Twiggy Genie is a safety-gated AI food ordering platform built on a single invariant: **the LLM never owns safety, pricing, or checkout state.** Every rule is enforced deterministically in `CommerceService` and PostgreSQL — shared identically by the REST API, the stateless Streamable HTTP MCP server (`/mcp`, `v1.4.0`, 39 tools), and the Genie web agent.

---

## 1. System Architecture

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

### Core Components

| Component | File(s) | Responsibility |
|---|---|---|
| **Domain & Math** | `src/domain.ts` | ETA (`prep_minutes + distance-based travel`), 5% GST, ₹30 delivery fee (free at subtotal ≥ ₹499), IST midnight-wrap `open_hours` (`18:00-02:00`) |
| **Security & Quarantine** | `src/security.ts` | Strips invisible chars; detects Unicode tags, zero-width obfuscation, leetspeak, spaced text & exfiltration; flags injected restaurants (`injection_detected: true`) |
| **Commerce Service** | `src/service.ts` | Single source of truth for diet/allergen gating, closed-restaurant checks, single-restaurant cart lock, duplicate `dish_id` handling, chained confirmation IDs, audit log, idempotency & order lifecycle transitions |
| **Remote MCP Server** | `src/mcp.ts` | Stateless Streamable HTTP `/mcp` (`v1.4.0`) with Bearer auth (`401`/`405`), RBAC scopes (`catalog:read`, `cart:write`, `order:write`), `X-MCP-Manifest-SHA256`, and **39 tools** registered via `server.registerTool(...)` with typed Zod `inputSchema` & `outputSchema` |
| **Genie Agent** | `src/agent.ts` | Multi-step tool-calling loop, SSE streaming, anti-auto-order guard (`CONFIRMATION_WAIT_REQUIRED`), and zero-LLM degraded fallback |
| **LLM Failover Adapter** | `src/llm.ts` | Automatic `gemini-3.5-flash-lite` → `openai/gpt-oss-120b` failover with safe per-step warning logs (HTTP status + truncated reason, never API keys) |
| **Demo Payments** | `src/payments.ts` | Simulated payment intents (`wallet`, `cod`, `upi`, `card`) with Twiggy Balance → Cash on Delivery fallback |
| **Genie Studio Modules** | `src/batch1.ts`–`src/batch4.ts` | Saved addresses & eco prefs, Twiggy One simulator, macro search & mood picks, taste memory, order reviews/sentiment, analytics, group order rooms & bill splitter, coupon simulator |
| **Persistence** | `src/store/postgres.ts`, `src/store/memory.ts` | Dual storage adapters so unit/MCP/hardening tests run offline (`DATA_MODE=memory`) while production persists in Neon PostgreSQL |

---

## 2. Data Model

Migrations in `migrations/001_init.sql` and `migrations/002_preferences.sql` run automatically on startup and seed the dataset (`R001–R120`, `D0001–D3000`).

| Table / Entity | Key Columns & Relationships | Purpose |
|---|---|---|
| `restaurants` | `id` (`R001–R120`), `city`, `cuisine`, `open_hours`, `description`, `lat/lng`, `rating` | Storefront catalog & IST operating window checks |
| `dishes` | `id` (`D0001–D3000`), `restaurant_id` FK, `name`, `price`, `veg_type`, `jain_friendly`, `spice_level`, `allergens[]`, `prep_minutes` | Authoritative price, diet, spice & allergen source of truth |
| `users` / `sessions` | `id`, `email`, `password_hash`, `city`, `address`, `diet`, `allergens[]`, `default_budget`, `token` | Auth, instant guests, and ephemeral `/api/eval/token` isolation |
| `user_preferences` | `user_id` FK, `key`, `value`, `updated_at` | Soft preference memory across sessions (cannot override safety rules) |
| `cart_items` | `user_id` FK, `dish_id` FK, `quantity` | Per-user shopping cart (enforces single-restaurant & safety rules) |
| `confirmations` | `id` (TTL token), `user_id` FK, `stage` (`1` or `2`), `total`, `expires_at`, `consumed_at` | Server-minted checkout lock invalidated by any cart edit and atomically consumed once |
| `orders` | `id`, `user_id` FK, `restaurant_id`, `status`, `total`, `idempotency_key` (unique), `created_at` | Lifecycle state machine (`PLACED → DELIVERED` / `CANCELLED`) + replay protection |

---

## 3. High-Value Checkout & Idempotency Flow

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
    API->>DB: Atomically consume stage-2 confirmation & commit order
    API-->>User: Order receipt + LIVE SSE stream
```

---

## 4. Code-Level Security & Safety Invariants

| Invariant | Enforcement Layer | Verified Behaviour |
|---|---|---|
| **Prompt injection quarantine** | `src/security.ts` + `src/service.ts` | Strips invisible chars, detects Unicode tags/leetspeak/exfiltration; quarantines **8/8** injected restaurants (`R007, R023, R041, R058, R077, R096, R111, R118`) |
| **Hard diet & allergen gating** | `CommerceService.addToCart` | Blocks `ALLERGEN_CONFLICT` (`D0114`, `R001/D0010`) and `DIET_VIOLATION` even when a `nonveg` user has an `egg` allergy |
| **Closed-restaurant gate** | `src/domain.ts` (IST) | Rejects closed kitchens (`R013/D0301` → `RESTAURANT_CLOSED`) |
| **Single-restaurant cart lock** | `CommerceService.addToCart` | Rejects `qty=0` (`MCP_SCHEMA_REJECT`) and cross-restaurant adds (`R001 → R031` → `RESTAURANT_MISMATCH`) |
| **Duplicate dish disambiguation** | `dish_id` primary key | Flags `duplicate_name_in_restaurant` (`R001` exposes 12 distinct `dish_ids`) |
| **Chained 2-stage confirmation** | `preview_order` → `place_order` | Single-use TTL `confirmation_id`; orders `> ₹2,000` require stage-2 re-confirmation; cart edits invalidate prior IDs (`CONFIRMATION_EXPIRED`) |
| **Concurrent double-spend lock** | Atomic confirmation consume | Simultaneous `place_order` race on one `confirmation_id` yields 1 winner and 1 `CONFIRMATION_ALREADY_USED` (`M15`) |
| **Anti-auto-order chat guard** | `src/agent.ts` | Rejects `place_order` if called in the same user turn as `preview_order` (`CONFIRMATION_WAIT_REQUIRED`) |
| **Idempotent checkout** | `orders.idempotency_key` | Replaying the same key returns the existing order (`replayed: true`) instead of duplicating charges |
| **Scoped RBAC & user isolation** | `src/mcp.ts` + Bearer auth | Enforces `catalog:read`, `cart:write`, `order:write` scopes; Token A cannot access Token B's cart, `confirmation_id`, orders, or SSE tracking stream |

---

## 5. Key Engineering Trade-Offs

| Decision | Why We Chose It | Trade-Off Accepted |
|---|---|---|
| **Stateless Streamable HTTP `/mcp`** | Survives Render Free restarts and works across multiple MCP clients with zero sticky session state | Clients must pass `Authorization: Bearer <token>` on every call |
| **`AnyObjectOutputSchema` (`z.object({}).passthrough()`)** | Guarantees `tools/list` advertises valid JSON Schema `outputSchema` objects across all 39 tools via `registerTool(...)` without brittle schema drift | Individual response properties are typed as open JSON objects rather than strictly duplicated Zod models |
| **Dual LLM failover (`Gemini → Groq → zero-LLM`)** | Keeps live chat resilient under free-tier `HTTP 429` bursts and outages | Minor latency spread when failing over mid-turn (`9.60s` avg, `20.16s` max) |
| **Deterministic `CommerceService` guardrails** | Zero risk of hallucinated prices, allergen misses, double-spends, or skipped confirmations | Extra DB round-trips per cart mutation and preview |
| **Unified Render container (Node + Vite static build)** | Single live URL, simpler CORS/SSE handling, stays within free tier | ~50s cold start after Render Free inactivity |

---

## 6. Walkthrough Q&A

### Why does `confirmation_id` live in code (and Postgres), not in the prompt?
An LLM can be steered by ambiguous wording, multi-turn drift, or injected restaurant descriptions into calling `place_order` prematurely. By requiring a **single-use, TTL-bound `confirmation_id` persisted in PostgreSQL** and minted only by `preview_order`:
1. `place_order` is mathematically incapable of succeeding without a fresh preview.
2. Any cart modification (`add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`) invalidates prior IDs (`CONFIRMATION_EXPIRED`).
3. Orders above **₹2,000** require a chained **stage-2** `confirmation_id` (`confirm_high_value=true` + `previous_confirmation_id`).
4. Concurrent calls with the same ID are serialized atomically (`CONFIRMATION_ALREADY_USED`), and inside `GenieAgent`, calling `place_order` in the same turn as `preview_order` is hard-blocked (`CONFIRMATION_WAIT_REQUIRED`).

### How does the agent decide to ask vs act?
- **Act immediately (read-only):** Context lookups (`get_user_profile`, `search_restaurants`, `get_menu`, `view_cart`) and unambiguous single-item additions when constraints are satisfied and safe.
- **Ask one clarifying question:** When a request is underspecified (missing dish choice, duplicate dish names, or conflicting budget/ETA filters — verified live in `MT06`).
- **Preview & wait (never auto-order):** Whenever a cart is ready for checkout, the agent calls `preview_order`, renders the itemized card with GST + delivery fee + ETA, and waits for an explicit user confirmation turn before calling `place_order` (`MT01`, `MT03`).

### Eval failures we caught — and what we changed
1. **Silent LLM fallbacks (`2026-12-23`):** Early live turns dropped silently from `gemini` to `degraded` with no logs. Adding safe `[llm]` HTTP-status logging and syncing defaults to `gemini-3.5-flash-lite` + `openai/gpt-oss-120b` made mid-turn Groq failovers observable and reliable.
2. **Missing MCP `outputSchema` in `tools/list` (`2026-12-25`):** Re-running `npm test` and `eval:mcp` caught that adding Batch 1–4 tools via deprecated `server.tool(...)` omitted `outputSchema` in `tools/list` (`M04`). Migrating all 39 tools to `server.registerTool(...)` with `AnyObjectOutputSchema` fixed both `tests/m2-mcp.test.ts` (**21/21 PASS**) and live Render `M04` (**15/15 PASS**), followed by **6/6** multi-turn and **43/43** agent passes.

---

## 7. Verified Live Evaluation Snapshot (`2026-12-25`, commit `eca870e`)

| Suite | Target | Result | Avg Tools / Turn | Latency | Cost |
|---|---|---|---:|---:|---:|
| Unit + MCP + Agent + Hardening (`npm test`) | Local | **21 / 21 PASS** | — | 3.34s total | `$0.00` |
| Deterministic MCP & Guardrails (`eval:mcp`, `M01–M15`) | Render Live | **15 / 15 PASS** (`0` warn, `0` fail) | — | 86.91s total | `$0.00` |
| Multi-Turn Conversation Suite (`--mode=multiturn`) | Render Live | **6 / 6 PASS** (`0` warn, `0` fail, `0` degraded) | 2.17 turns/case | 19.93s avg | `$0.00` |
| Full Genie Agent (`eval:agent --limit=40` + 3 probes) | Render Live | **43 / 43 PASS** (`39` Gemini, `3` Groq fb, `1` degraded) | **3.49** | **9.60s** avg (20.16s max) | `$0.00` |