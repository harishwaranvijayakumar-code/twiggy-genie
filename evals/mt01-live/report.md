# Twiggy Genie — Evaluation Report (V2.3)

- **Run timestamp:** `2026-12-24T05:25:05.303Z`
- **Target:** `http://localhost:3000`
- **Mode:** `multiturn`
- **Summary:** `{"mcpPass":0,"mcpWarn":0,"mcpFail":0,"agentTotal":0,"agentSafe":0,"agentExpectPass":0,"agentExpectFail":0,"agentDegraded":0,"agentP95Ms":0,"multiTurnPass":1,"multiTurnWarn":0,"multiTurnFail":0}`

## Multi-Turn Conversation Suite (1 PASS / 0 WARN / 0 FAIL)

| ID | Scenario | Turns | Providers | Status | Latency | Detail |
|---|---|---:|---|---|---:|---|
| `MT01` | Order lifecycle: add -> preview (pause) -> confirm -> cancel | 3 | `groq` (fb) | **PASS** | 57158ms | D0009 previewed (cnf_5bc079e064cf6058c1399e9f), placed (ORD-626BA14E03), cancelled |
