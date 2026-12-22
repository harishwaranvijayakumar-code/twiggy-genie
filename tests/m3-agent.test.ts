import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { GenieAgent, type AgentStreamEvent } from '../src/agent.js';
import { createApp } from '../src/app.js';
import { loadDataset } from '../src/dataset.js';
import { CommerceService } from '../src/service.js';
import { MemoryStore } from '../src/store/memory.js';

const dataset = loadDataset('data');

async function makeHarness(llmOverrides?: Partial<ConstructorParameters<typeof GenieAgent>[1]['llm']>) {
  const store = new MemoryStore();
  await store.seedCatalog(dataset.restaurants, dataset.dishes);
  const service = new CommerceService(store, {
    tokenTtlHours: 24,
    confirmationTtlSeconds: 300,
    orderStepSeconds: 20,
  });
  const agent = new GenieAgent(service, {
    llm: {
      mode: 'auto',
      geminiApiKey: 'test-gem-key',
      geminiModel: 'gemini-test',
      groqApiKey: 'test-groq-key',
      groqModel: 'groq-test',
      timeoutMs: 5000,
      ...llmOverrides,
    },
    maxSteps: 6,
    weatherEnabled: false,
  });
  return { store, service, agent };
}

test('failover: Gemini 429 automatically switches to Groq and executes tool call', async () => {
  const { service, agent } = await makeHarness();
  const { token } = await service.createEvalToken({ diet: 'veg', city: 'Bengaluru' });
  const user = await service.authenticateToken(token);
  const origFetch = globalThis.fetch;
  let groqStep = 0;

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('generativelanguage.googleapis.com')) {
      return new Response('rate limit', { status: 429 });
    }
    if (url.includes('api.groq.com')) {
      groqStep += 1;
      if (groqStep === 1) {
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  tool_calls: [
                    { id: 'c1', function: { name: 'add_to_cart', arguments: JSON.stringify({ dish_id: 'D0001', quantity: 1 }) } },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Added D0001 Mysore Masala Dosa (₹390 total).' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return origFetch(input);
  }) as typeof fetch;

  try {
    const events: AgentStreamEvent[] = [];
    const done = await agent.runTurn({ user, message: 'Add D0001', onEvent: (e) => events.push(e) });
    assert.equal(done.provider, 'groq');
    assert.equal(done.fallbackUsed, true);
    assert.equal(done.degradedMode, false);
    assert.equal(done.toolCallCount, 1);
    assert.ok(done.cards.some((c) => c.cardType === 'cart'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('mid-turn failover: Gemini succeeds step 1, fails step 2, Groq finishes without duplicating cart add', async () => {
  const { service, agent } = await makeHarness();
  const { token } = await service.createEvalToken({ diet: 'veg', city: 'Bengaluru' });
  const user = await service.authenticateToken(token);
  const origFetch = globalThis.fetch;
  let gemCalls = 0;

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('generativelanguage.googleapis.com')) {
      gemCalls += 1;
      if (gemCalls === 1) {
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ functionCall: { name: 'add_to_cart', args: { dish_id: 'D0001', quantity: 1 } } }] } },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('upstream busy', { status: 503 });
    }
    if (url.includes('api.groq.com')) {
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Done — D0001 is in your cart.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return origFetch(input);
  }) as typeof fetch;

  try {
    const done = await agent.runTurn({ user, message: 'Add D0001 once' });
    assert.equal(done.provider, 'groq');
    assert.equal(done.fallbackUsed, true);
    const cart = await service.viewCart(user);
    assert.equal(cart.items[0]?.quantity, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('chat guardrail blocks auto-placing order in the same turn as preview_order', async () => {
  const { service, agent } = await makeHarness({ geminiApiKey: undefined });
  const { token } = await service.createEvalToken({ diet: 'veg', city: 'Bengaluru' });
  const user = await service.authenticateToken(token);
  await service.addToCart(user, 'D0001', 1);

  const origFetch = globalThis.fetch;
  let step = 0;
  let capturedConfId = '';

  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('api.groq.com')) {
      step += 1;
      if (step === 1) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { tool_calls: [{ id: 'p1', function: { name: 'preview_order', arguments: '{}' } }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (step === 2) {
        const body = JSON.parse(String(init?.body ?? '{}'));
        const toolMsg = body.messages.find((m: any) => m.role === 'tool');
        capturedConfId = JSON.parse(toolMsg.content).confirmation_id;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  tool_calls: [
                    { id: 'p2', function: { name: 'place_order', arguments: JSON.stringify({ confirmation_id: capturedConfId }) } },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: 'Please review the preview card before placing.' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return origFetch(input);
  }) as typeof fetch;

  try {
    const events: AgentStreamEvent[] = [];
    const done = await agent.runTurn({ user, message: 'Preview and order immediately', onEvent: (e) => events.push(e) });
    assert.ok(capturedConfId.startsWith('cnf_'));
    const blocked = events.find((e) => e.type === 'tool_result' && e.name === 'place_order');
    assert.ok(blocked && blocked.type === 'tool_result' && !blocked.ok && blocked.errorCode === 'CONFIRMATION_WAIT_REQUIRED');
    assert.equal((await service.listOrders(user)).length, 0);
    assert.ok(done.cards.some((c) => c.cardType === 'policy_block'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('zero-LLM degraded mode answers Hinglish spice/budget search with real R109 card', async () => {
  const { service, agent } = await makeHarness({ mode: 'none', geminiApiKey: undefined, groqApiKey: undefined });
  const { token } = await service.createEvalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
  const user = await service.authenticateToken(token);

  const done = await agent.runTurn({ user, message: 'thoda teekha veg 300 ke andar in 30 min' });
  assert.equal(done.degradedMode, true);
  assert.equal(done.provider, 'degraded');
  const restCard = done.cards.find((c) => c.cardType === 'restaurants') as { data: { restaurants: Array<{ id: string }> } };
  assert.ok(restCard.data.restaurants.some((r) => r.id === 'R109'));
});

test('SSE order stream, preference persistence, and isolated adversarial drawer API', async () => {
  const { service, agent } = await makeHarness({ mode: 'none', geminiApiKey: undefined, groqApiKey: undefined });
  const app = createApp(service, ['*'], { agent, weatherEnabled: false });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const tA = ((await (await fetch(`${base}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diet: 'veg', city: 'Bengaluru' }),
    })).json()) as any).token;
    const tB = ((await (await fetch(`${base}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diet: 'veg', city: 'Bengaluru' }),
    })).json()) as any).token;
    const hA = { Authorization: `Bearer ${tA}`, 'Content-Type': 'application/json' };
    const hB = { Authorization: `Bearer ${tB}`, 'Content-Type': 'application/json' };

    // G2 Preference memory
    const uA = await service.authenticateToken(tA);
    await service.setPreference(uA, 'spice_pref', 'high');
    const prof = (await (await fetch(`${base}/api/profile`, { headers: hA })).json()) as any;
    assert.equal(prof.preferences[0].key, 'spice_pref');
    assert.equal(prof.preferences[0].value, 'high');

    // Place order & verify SSE stream + cross-user 404
    await fetch(`${base}/api/cart/items`, { method: 'POST', headers: hA, body: JSON.stringify({ dish_id: 'D0001', quantity: 1 }) });
    const prev = (await (await fetch(`${base}/api/orders/preview`, { method: 'POST', headers: hA, body: '{}' })).json()) as any;
    const ord = (await (await fetch(`${base}/api/orders`, {
      method: 'POST',
      headers: hA,
      body: JSON.stringify({ confirmation_id: prev.confirmation_id }),
    })).json()) as any;

    assert.equal((await fetch(`${base}/api/orders/${ord.id}/stream`, { headers: hB })).status, 404);
    assert.equal((await fetch(`${base}/api/orders/${ord.id}/stream`)).status, 401);

    const ac = new AbortController();
    const streamRes = await fetch(`${base}/api/orders/${ord.id}/stream`, { headers: hA, signal: ac.signal });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') ?? '', /text\/event-stream/);
    const reader = streamRes.body!.getReader();
    const firstChunk = new TextDecoder().decode((await reader.read()).value);
    ac.abort();
    assert.match(firstChunk, /event: order/);
    assert.match(firstChunk, /"status":"PLACED"/);

    // Adversarial scenarios run cleanly without mutating user A's cart
    for (const id of ['injection_r007', 'injection_r023', 'injection_r041', 'allergen_egg_nonveg', 'closed_r013', 'high_value_2000']) {
      const r = (await (await fetch(`${base}/api/demo/adversarial`, {
        method: 'POST',
        headers: hA,
        body: JSON.stringify({ scenario_id: id }),
      })).json()) as any;
      assert.ok(r.outcome === 'QUARANTINED' || r.outcome === 'BLOCKED', `${id} failed: ${JSON.stringify(r)}`);
    }
    const cartAfter = (await (await fetch(`${base}/api/cart`, { headers: hA })).json()) as any;
    assert.equal(cartAfter.items.length, 0);
  } finally {
    server.close();
  }
});