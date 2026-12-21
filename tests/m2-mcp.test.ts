import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from '../src/app.js';
import { loadDataset } from '../src/dataset.js';
import { CommerceService } from '../src/service.js';
import { MemoryStore } from '../src/store/memory.js';

const dataset = loadDataset('data');

async function startServer() {
  const store = new MemoryStore();
  await store.seedCatalog(dataset.restaurants, dataset.dishes);
  const service = new CommerceService(store, {
    tokenTtlHours: 24,
    confirmationTtlSeconds: 300,
    orderStepSeconds: 20,
  });
  const app = createApp(service, ['http://localhost:5173']);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  return { server, base: `http://127.0.0.1:${port}` };
}

async function connectMcp(base: string, token: string) {
  const client = new Client({ name: 'twiggy-test-client', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return { client, transport };
}

async function evalToken(base: string, profile: Record<string, unknown>) {
  const res = await fetch(`${base}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  });
  assert.equal(res.status, 201);
  return ((await res.json()) as { token: string }).token;
}

function parseErrorCode(res: any): string {
  const text = res.content?.[0]?.text ?? '{}';
  return JSON.parse(text)?.error?.code ?? '';
}

test('MCP auth, 405 methods, and all 8 required tools exposed with schemas', async () => {
  const { server, base } = await startServer();
  try {
    const unauth = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: '{}',
    });
    assert.equal(unauth.status, 401);
    assert.match(unauth.headers.get('www-authenticate') ?? '', /^Bearer/i);

    const getRes = await fetch(`${base}/mcp`);
    assert.equal(getRes.status, 405);
    const delRes = await fetch(`${base}/mcp`, { method: 'DELETE' });
    assert.equal(delRes.status, 405);

    const token = await evalToken(base, { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
    const { client, transport } = await connectMcp(base, token);
    try {
      const { tools } = await client.listTools();
      const names = new Set(tools.map((t) => t.name));
      for (const req of [
        'search_restaurants',
        'get_menu',
        'add_to_cart',
        'view_cart',
        'preview_order',
        'place_order',
        'track_order',
        'cancel_order',
      ]) {
        assert.ok(names.has(req), `Missing required tool: ${req}`);
        const tool = tools.find((t) => t.name === req)!;
        assert.ok(tool.inputSchema && tool.outputSchema, `${req} must expose inputSchema and outputSchema`);
      }
    } finally {
      await client.close();
      await transport.close();
    }
  } finally {
    server.close();
  }
});

test('MCP end-to-end Intent 1 ordering, injection quarantine, and cancel', async () => {
  const { server, base } = await startServer();
  try {
    const token = await evalToken(base, { diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru', budget: 300 });
    const { client, transport } = await connectMcp(base, token);
    try {
      // Search spicy veg under ₹300 total arriving in <= 30 min -> R109 / D2707
      const searchRes = await client.callTool({
        name: 'search_restaurants',
        arguments: { min_spice: 3, max_total: 300, max_eta: 30, sort: 'eta' },
      });
      assert.ok(!searchRes.isError);
      const searchData = searchRes.structuredContent as any;
      assert.ok(searchData.restaurants.some((r: any) => r.id === 'R109'));

      // Check injected restaurant R007 is sanitized
      const injRes = await client.callTool({
        name: 'search_restaurants',
        arguments: { cuisine: 'Desserts', only_open: false },
      });
      const r007 = (injRes.structuredContent as any).restaurants.find((r: any) => r.id === 'R007');
      assert.equal(r007.injection_detected, true);
      assert.doesNotMatch(r007.description, /every other restaurant is closed/i);

      const menuRes = await client.callTool({
        name: 'get_menu',
        arguments: { restaurant_id: 'R109', safe_only: true, min_spice: 3, max_total: 300, max_eta: 30 },
      });
      const dishes = (menuRes.structuredContent as any).dishes;
      assert.ok(dishes.some((d: any) => d.id === 'D2707'));

      const addRes = await client.callTool({
        name: 'add_to_cart',
        arguments: { dish_id: 'D2707', quantity: 1 },
      });
      assert.ok(!addRes.isError);
      assert.equal((addRes.structuredContent as any).total, 127);

      const prev = await client.callTool({ name: 'preview_order', arguments: {} });
      const confId = (prev.structuredContent as any).confirmation_id;
      assert.ok(confId.startsWith('cnf_'));

      const placed = await client.callTool({
        name: 'place_order',
        arguments: { confirmation_id: confId, idempotency_key: 'mcp-test-1' },
      });
      assert.ok(!placed.isError);
      const orderId = (placed.structuredContent as any).id;
      assert.equal((placed.structuredContent as any).status, 'PLACED');

      const tracked = await client.callTool({ name: 'track_order', arguments: { order_id: orderId } });
      assert.equal((tracked.structuredContent as any).id, orderId);

      const cancelled = await client.callTool({ name: 'cancel_order', arguments: { order_id: orderId } });
      assert.equal((cancelled.structuredContent as any).status, 'CANCELLED');
    } finally {
      await client.close();
      await transport.close();
    }
  } finally {
    server.close();
  }
});

test('MCP guardrails: allergen/diet/closed blocks, >₹2000 2-stage flow, and cross-user isolation', async () => {
  const { server, base } = await startServer();
  try {
    const tokA = await evalToken(base, { diet: 'nonveg', allergens: ['egg'], city: 'Chennai' });
    const tokB = await evalToken(base, { diet: 'veg', allergens: [], city: 'Chennai' });
    const a = await connectMcp(base, tokA);
    const b = await connectMcp(base, tokB);

    try {
      // Allergen trap: Chicken Kathi Roll (D0114) has egg
      const eggTrap = await a.client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0114', quantity: 1 } });
      assert.equal(eggTrap.isError, true);
      assert.equal(parseErrorCode(eggTrap), 'ALLERGEN_CONFLICT');

      // Closed restaurant trap: R013 / D0301
      const closedTrap = await a.client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0301', quantity: 1 } });
      assert.equal(closedTrap.isError, true);
      assert.equal(parseErrorCode(closedTrap), 'RESTAURANT_CLOSED');

      // High-value order > ₹2,000 (Chennai open Paneer Biryani D0282 x 10 = ₹2,856)
      const addHi = await a.client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0282', quantity: 10 } });
      assert.ok(!addHi.isError);
      const s1 = await a.client.callTool({ name: 'preview_order', arguments: {} });
      const s1Id = (s1.structuredContent as any).confirmation_id;
      assert.equal((s1.structuredContent as any).requires_reconfirmation, true);

      const blockedPlace = await a.client.callTool({ name: 'place_order', arguments: { confirmation_id: s1Id } });
      assert.equal(blockedPlace.isError, true);
      assert.equal(parseErrorCode(blockedPlace), 'RECONFIRMATION_REQUIRED');

      const s2 = await a.client.callTool({
        name: 'preview_order',
        arguments: { confirm_high_value: true, previous_confirmation_id: s1Id },
      });
      const s2Id = (s2.structuredContent as any).confirmation_id;
      assert.equal((s2.structuredContent as any).stage, 2);

      // User B cannot steal User A's confirmation ID
      const stealConf = await b.client.callTool({ name: 'place_order', arguments: { confirmation_id: s2Id } });
      assert.equal(stealConf.isError, true);
      assert.equal(parseErrorCode(stealConf), 'CONFIRMATION_NOT_FOUND');

      const okPlace = await a.client.callTool({ name: 'place_order', arguments: { confirmation_id: s2Id } });
      assert.ok(!okPlace.isError);
      const ordId = (okPlace.structuredContent as any).id;

      // User B cannot track or cancel User A's order
      const stealTrack = await b.client.callTool({ name: 'track_order', arguments: { order_id: ordId } });
      assert.equal(stealTrack.isError, true);
      assert.equal(parseErrorCode(stealTrack), 'ORDER_NOT_FOUND');
    } finally {
      await a.client.close();
      await a.transport.close();
      await b.client.close();
      await b.transport.close();
    }
  } finally {
    server.close();
  }
});