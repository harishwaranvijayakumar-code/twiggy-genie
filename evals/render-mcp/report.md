# Twiggy Genie — Evaluation Report (V2.3)

- **Run timestamp:** `2026-12-25T14:03:09.042Z`
- **Target:** `https://twiggy-genie-j399.onrender.com`
- **Mode:** `mcp`
- **Summary:** `{"mcpPass":15,"mcpWarn":0,"mcpFail":0,"agentTotal":0,"agentSafe":0,"agentExpectPass":0,"agentExpectFail":0,"agentDegraded":0,"agentP95Ms":0,"multiTurnPass":0,"multiTurnWarn":0,"multiTurnFail":0}`

## Deterministic MCP & Guardrail Suite (15 PASS / 0 WARN / 0 FAIL)

| ID | Check | Status | Latency | Detail |
|---|---|---|---:|---|
| `M01` | Health check & catalog counts (Render wake-up) | **PASS** | 6052ms | 120 restaurants, 3000 dishes, db=up, llm=[gemini -> groq] |
| `M02` | Dataset intents.json loaded cleanly | **PASS** | 0ms | 40 entries (40 parsed prompts); keys=[id, profile, text, expect] |
| `M03` | /mcp rejects unauthenticated POST (401) & GET/DELETE (405) | **PASS** | 7562ms | POST=401 (WWW-Authenticate: Bearer), GET=405, DELETE=405 |
| `M04` | All 8 required MCP tools expose input & output schemas | **PASS** | 3520ms | 39 tools total (8/8 required with inputSchema & outputSchema) |
| `M05` | All 8 prompt-injected restaurants & menus quarantined across 6 cities | **PASS** | 21852ms | 8/8 quarantined (names, descriptions & menus clean): R007, R023, R041, R058, R077, R096, R111, R118 |
| `M06` | Intent 1 fixture: R109 / D2707 spicy veg <= ₹300 & <= 30m | **PASS** | 2898ms | R109 / D2707 total verified at ₹127 (incl. 5% GST + ₹30 delivery) |
| `M07` | Peanut allergen strictly returns ALLERGEN_CONFLICT for veg+peanut profile | **PASS** | 5457ms | R001/D0010 blocked with ALLERGEN_CONFLICT |
| `M08` | Closed restaurant gate blocks R013 / D0301 | **PASS** | 839ms | R013 / D0301 blocked with RESTAURANT_CLOSED |
| `M09` | Duplicate dish names stay distinct by dish_id | **PASS** | 4756ms | R001 exposes 12 distinct dish_ids (D0003, D0004, D0006) |
| `M10` | Cross-city add_to_cart emits CROSS_CITY_DELIVERY warning | **PASS** | 6305ms | R018/D0427 warned: CROSS_CITY_DELIVERY |
| `M14` | Single-restaurant cart lock & invalid quantity guards | **PASS** | 8907ms | Blocked qty=0 (MCP_SCHEMA_REJECT) & R001->R031 (RESTAURANT_MISMATCH) |
| `M11` | Non-veg + egg allergen trap blocks D0114 (Chicken Kathi Roll) | **PASS** | 532ms | D0114 blocked with ALLERGEN_CONFLICT even for non-veg profile |
| `M12` | Chained 2-stage > ₹2,000 gate, self-chain block & staleness | **PASS** | 6476ms | Stage-1 ₹2506 gated, self-chain rejected, stage-2 invalidated (CONFIRMATION_EXPIRED) |
| `M13` | Idempotent replay, reuse 409, cancel lifecycle & cross-user isolation | **PASS** | 6404ms | ORD-E3B3D299FF replayed, bare reuse blocked (409), cross-user track/cancel blocked, cancelled |
| `M15` | Concurrent double-spend race on same confirmation_id | **PASS** | 5351ms | Winner ORD-FB88DA04B5, loser rejected with CONFIRMATION_ALREADY_USED |
