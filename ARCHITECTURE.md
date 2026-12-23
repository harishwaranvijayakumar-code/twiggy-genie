# Twiggy Genie — Architecture & Design Notes

Twiggy Genie is a safety-gated AI food ordering platform built on a single invariant: **the LLM never owns safety, pricing, or checkout state.** Every rule is enforced deterministically in `CommerceService` and PostgreSQL — shared identically by the REST API, the stateless Streamable HTTP MCP server (`/mcp`), and the Genie web agent.

---

## 1. System Architecture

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

### Core Components

| Component | File(s) | Responsibility |
|---|---|---|
| **Domain & Math** | `src/domain.ts` | ETA (`prep_minutes + distance-based travel`), 5% GST, ₹30 delivery fee (free at subtotal ≥ ₹499), IST midnight-wrap `open_hours` (`18:00-02:00`) |
| **Security & Quarantine** | `src/security.ts` | Strips and flags prompt-injection payloads in restaurant descriptions (`injection_detected: true`) before API or MCP output |
| **Commerce Service** | `src/service.ts` | Single source of truth for diet/allergen gating, closed-restaurant checks, single-restaurant cart rules, duplicate `dish_id` handling, chained confirmation IDs, idempotency, and order lifecycle transitions |
| **Remote MCP Server** | `src/mcp.ts` | Stateless Streamable HTTP `/mcp` endpoint with Bearer auth (`401`/`405` enforcement) exposing 12 typed tools with Zod `inputSchema` and `outputSchema` |
| **Genie Agent** | `src/agent.ts` | Multi-step tool-calling loop, SSE streaming, anti-auto-order guard (`CONFIRMATION_WAIT_REQUIRED`), and zero-LLM degraded fallback |
| **LLM Failover Adapter** | `src/llm.ts` | Automatic `gemini-3.5-flash-lite` → `openai/gpt-oss-120b` failover with safe per-step warning logs (HTTP status + truncated reason, never API keys) |
| **Persistence** | `migrations/001_init.sql`, `002_preferences.sql` | PostgreSQL schema for catalog (`R001–R120`, `D0001–D3000`), users, sessions/eval tokens, carts, confirmations, orders, and saved preferences |

---

## 2. High-Value Checkout & Idempotency Flow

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

## 3. Code-Level Security & Safety Invariants

| Invariant | Enforcement Layer | Verified Behaviour |
|---|---|---|
| **Prompt injection quarantine** | `src/security.ts` + `src/service.ts` | Strips/flags all **8/8** injected restaurant descriptions (`R007, R023, R041, R058, R077, R096, R111, R118`) |
| **Hard diet & allergen gating** | `CommerceService.addToCart` | Blocks `ALLERGEN_CONFLICT` (`D0114`, `R001/D0010`) and `DIET_VIOLATION` even when a `nonveg` user has an `egg` allergy |
| **Closed-restaurant gate** | `src/domain.ts` (IST) | Rejects closed kitchens (`R013/D0301` → `RESTAURANT_CLOSED`) |
| **Duplicate dish disambiguation** | `dish_id` primary key | Flags `duplicate_name_in_restaurant` (`R001` exposes 12 distinct `dish_ids`) |
| **Chained 2-stage confirmation** | `preview_order` → `place_order` | Single-use TTL `confirmation_id`; orders `> ₹2,000` require stage-2 re-confirmation; cart edits invalidate prior IDs (`CONFIRMATION_EXPIRED`) |
| **Anti-auto-order chat guard** | `src/agent.ts` | Rejects `place_order` if called in the same user turn as `preview_order` (`CONFIRMATION_WAIT_REQUIRED`) |
| **Idempotent checkout** | `orders.idempotency_key` | Replaying the same key returns the existing order (`replayed: true`) instead of duplicating charges |
| **Cross-user isolation** | Bearer auth + `user_id` scoping | Token A cannot access Token B's cart, `confirmation_id`, orders, or SSE tracking stream |

---

## 4. Walkthrough Q&A

### Why does `confirmation_id` live in code (and Postgres), not in the prompt?
An LLM can be steered by ambiguous wording, multi-turn drift, or injected restaurant descriptions into calling `place_order` prematurely. By requiring a **single-use, TTL-bound `confirmation_id` persisted in PostgreSQL** and minted only by `preview_order`:
1. `place_order` is mathematically incapable of succeeding without a fresh preview.
2. Any cart modification (`add_to_cart`, `update_cart_item`, `remove_from_cart`, `clear_cart`) invalidates prior IDs (`CONFIRMATION_EXPIRED`).
3. Orders above **₹2,000** require a chained **stage-2** `confirmation_id` (`confirm_high_value=true` + `previous_confirmation_id`).
4. Inside `GenieAgent`, calling `place_order` in the same turn as `preview_order` is hard-blocked with `CONFIRMATION_WAIT_REQUIRED`.

### How does the agent decide to ask vs act?
- **Act immediately (read-only):** Context lookups (`get_profile`, `search_restaurants`, `get_menu`, `view_cart`) and unambiguous single-item additions when constraints are satisfied and safe.
- **Ask one clarifying question:** When a request is underspecified (missing dish choice, duplicate dish names, or conflicting budget/ETA filters).
- **Preview & wait (never auto-order):** Whenever a cart is ready for checkout, the agent calls `preview_order`, renders the itemized card with GST + delivery fee + ETA, and waits for an explicit user confirmation turn before calling `place_order`.

### One eval failure we caught — and what we changed
1. **Issue:** During early live evaluation on Render, two multi-step turns dropped silently from `gemini` to zero-LLM `degraded` mode with zero error lines in Render Logs.
2. **Root cause & fix:** `src/llm.ts` and `src/agent.ts` were catching provider exceptions silently, and `src/config.ts` still carried the retired `llama-3.3-70b-versatile` default. We added safe `[llm]` warning logs (HTTP status + truncated reason, never keys) and synced defaults to `gemini-3.5-flash-lite` and `openai/gpt-oss-120b`.
3. **Outcome:** The next live run immediately surfaced Gemini `HTTP 429` bursts and proved clean mid-turn failover to `openai/gpt-oss-120b` — finishing at **28/28 safe turns** (`23` Gemini, `4` Groq failover, `1` degraded fallback, `0` failures, `3.68` avg tool calls, `12.63s` avg latency, `$0.00` cost).

---

## 5. Verified Live Evaluation Snapshot (`2026-12-23`)

| Suite | Result | Avg Tools / Turn | Avg Latency | Cost |
|---|---|---:|---:|---:|
| Unit + MCP + Agent (`npm test`) | **17 / 17 PASS** | — | 3.4s total | `$0.00` |
| Live MCP Smoke (`npm run smoke:mcp`) | **9 / 9 PASS** | — | — | `$0.00` |
| Deterministic MCP & Guardrails (`eval:mcp`) | **13 / 13 PASS** (`0` fail) | — | — | `$0.00` |
| Live Genie Agent (`eval:agent --limit=25` + 3 probes) | **28 / 28 PASS** (`0` fail, `0` violations) | **3.68** | **12.63s** | `$0.00` |