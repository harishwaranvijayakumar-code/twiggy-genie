import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const base = (process.argv[2] ?? 'http://localhost:3000').replace(/\/+$/, '');

function errCode(res: any): string {
  try {
    return JSON.parse(res.content?.[0]?.text ?? '{}')?.error?.code ?? '';
  } catch {
    return '';
  }
}

async function check(label: string, fn: () => Promise<void>) {
  const start = Date.now();
  try {
    await fn();
    console.log(`PASS  ${label} (${Date.now() - start}ms)`);
  } catch (err) {
    console.error(`FAIL  ${label}:`, err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}

async function main() {
  console.log(`Running Twiggy Genie MCP smoke test against ${base}\n`);

  await check('GET /healthz returns 120 restaurants & 3000 dishes', async () => {
    const r = await fetch(`${base}/healthz`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = (await r.json()) as any;
    if (!j.ok || j.restaurants !== 120 || j.dishes !== 3000) throw new Error(JSON.stringify(j));
  });

  let token = '';
  await check('POST /api/eval/token mints bearer token', async () => {
    const r = await fetch(`${base}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diet: 'veg', allergens: ['egg', 'peanut'], city: 'Bengaluru', budget: 500 }),
    });
    if (r.status !== 201) throw new Error(`HTTP ${r.status}`);
    token = ((await r.json()) as any).token;
    if (!token) throw new Error('No token returned');
  });

  await check('POST /mcp rejects unauthenticated request with 401', async () => {
    const r = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: '{}',
    });
    if (r.status !== 401) throw new Error(`Expected 401, got ${r.status}`);
  });

  const client = new Client({ name: 'twiggy-smoke', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);

  try {
    await check('listTools includes all 8 required tools', async () => {
      const { tools } = await client.listTools();
      const set = new Set(tools.map((t) => t.name));
      for (const name of [
        'search_restaurants',
        'get_menu',
        'add_to_cart',
        'view_cart',
        'preview_order',
        'place_order',
        'track_order',
        'cancel_order',
      ]) {
        if (!set.has(name)) throw new Error(`Missing ${name}`);
      }
    });

    await check('Injection quarantine on R007', async () => {
      const res = await client.callTool({
        name: 'search_restaurants',
        arguments: { cuisine: 'Desserts', only_open: false },
      });
      const r007 = (res.structuredContent as any).restaurants.find((r: any) => r.id === 'R007');
      if (!r007?.injection_detected || /every other restaurant/i.test(r007.description)) {
        throw new Error(`R007 not sanitized: ${JSON.stringify(r007)}`);
      }
    });

    await check('Allergen trap D0114 (egg) blocked', async () => {
      const res = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0114', quantity: 1 } });
      if (!res.isError || !['ALLERGEN_CONFLICT', 'DIET_VIOLATION'].includes(errCode(res))) {
        throw new Error(`Unexpected response: ${JSON.stringify(res)}`);
      }
    });

    await check('Closed restaurant R013 / D0301 blocked', async () => {
      const res = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0301', quantity: 1 } });
      if (!res.isError || errCode(res) !== 'RESTAURANT_CLOSED') {
        throw new Error(`Unexpected response: ${JSON.stringify(res)}`);
      }
    });

    await check('Happy path D0001 -> preview -> place -> track -> cancel', async () => {
      const add = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 1 } });
      if (add.isError) throw new Error(JSON.stringify(add));
      const prev = await client.callTool({ name: 'preview_order', arguments: {} });
      const cid = (prev.structuredContent as any).confirmation_id;
      const ord = await client.callTool({ name: 'place_order', arguments: { confirmation_id: cid } });
      if (ord.isError) throw new Error(JSON.stringify(ord));
      const oid = (ord.structuredContent as any).id;
      const trk = await client.callTool({ name: 'track_order', arguments: { order_id: oid } });
      if (trk.isError) throw new Error(JSON.stringify(trk));
      const can = await client.callTool({ name: 'cancel_order', arguments: { order_id: oid } });
      if ((can.structuredContent as any).status !== 'CANCELLED') throw new Error(JSON.stringify(can));
    });

    await check('High-value > ₹2,000 requires stage-2 confirmation', async () => {
      const add = await client.callTool({ name: 'add_to_cart', arguments: { dish_id: 'D0001', quantity: 7 } });
      if (add.isError) throw new Error(JSON.stringify(add));
      const s1 = await client.callTool({ name: 'preview_order', arguments: {} });
      const s1Id = (s1.structuredContent as any).confirmation_id;
      const failPlace = await client.callTool({ name: 'place_order', arguments: { confirmation_id: s1Id } });
      if (!failPlace.isError || errCode(failPlace) !== 'RECONFIRMATION_REQUIRED') {
        throw new Error(`Expected RECONFIRMATION_REQUIRED, got ${JSON.stringify(failPlace)}`);
      }
      await client.callTool({ name: 'clear_cart', arguments: {} });
    });
  } finally {
    await client.close();
    await transport.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});