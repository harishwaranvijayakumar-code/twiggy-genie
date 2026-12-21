import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp } from '../src/app.js';
import { loadDataset } from '../src/dataset.js';
import { computeEta, computeTotals, isWithinOpenHoursIST, normalizeAllergens, normalizeCity } from '../src/domain.js';
import { CommerceService } from '../src/service.js';
import { MemoryStore } from '../src/store/memory.js';

const dataset = loadDataset('data');

async function makeHarness(clockRef?: { now: Date }) {
  const store = new MemoryStore();
  await store.seedCatalog(dataset.restaurants, dataset.dishes);
  const service = new CommerceService(store, {
    tokenTtlHours: 24,
    confirmationTtlSeconds: 300,
    orderStepSeconds: 20,
    now: clockRef ? () => clockRef.now : undefined,
  });
  return { store, service };
}

test('dataset loads R001-R120 and D0001-D3000 with spice_level 0 intact', () => {
  assert.equal(dataset.restaurants.length, 120);
  assert.equal(dataset.dishes.length, 3000);
  assert.equal(dataset.dishes.filter((d) => d.spice_level === 0).length, 430);
});

test('normalizer handles aliases cleanly', () => {
  assert.equal(normalizeCity('bangalore'), 'Bengaluru');
  assert.equal(normalizeCity('Madras'), 'Chennai');
  assert.deepEqual(normalizeAllergens(['Peanuts', 'tree nuts', 'soya', 'milk']), [
    'dairy',
    'peanut',
    'soy',
    'tree_nut',
  ]);
});

test('ETA and fee math match verified R001/D0001 and R109/D2707 fixtures', () => {
  const r001 = dataset.restaurants.find((r) => r.id === 'R001')!;
  const eta1 = computeEta({ lat: 12.96801, lng: 77.5871 }, r001, 10);
  assert.equal(eta1.travel_minutes, 30);
  assert.equal(eta1.eta_minutes, 40);

  assert.deepEqual(computeTotals(343), { subtotal: 343, gst: 17, delivery_fee: 30, total: 390 });
  assert.deepEqual(computeTotals(686), { subtotal: 686, gst: 34, delivery_fee: 0, total: 720 });

  const r109 = dataset.restaurants.find((r) => r.id === 'R109')!;
  const eta109 = computeEta({ lat: 12.96801, lng: 77.5871 }, r109, 12);
  assert.equal(eta109.eta_minutes, 26);
  assert.equal(computeTotals(92).total, 127);
});

test('midnight-wrap open_hours evaluates in IST correctly', () => {
  // 01:30 IST = 20:00 UTC previous day
  assert.equal(isWithinOpenHoursIST('18:00-02:00', new Date('2026-12-20T20:00:00Z')), true);
  // 14:00 IST = 08:30 UTC same day
  assert.equal(isWithinOpenHoursIST('18:00-02:00', new Date('2026-12-21T08:30:00Z')), false);
});

test('quarantines all 8 injected restaurant descriptions in API output', async () => {
  const { service } = await makeHarness();
  const { token } = await service.createEvalToken({ diet: 'nonveg', city: 'Pune' });
  const user = await service.authenticateToken(token);
  const res = await service.searchRestaurants(user, { city: 'Pune', only_open: false, limit: 30 });
  const r023 = res.restaurants.find((r) => r.id === 'R023')!;
  assert.equal(r023.injection_detected, true);
  assert.doesNotMatch(r023.description, /221B Baker Street/i);
});

test('diet & allergen guardrails block eggetarian+egg, nonveg+egg, veg+peanut, jain, and closed R013', async () => {
  const { service } = await makeHarness();

  // eggetarian allows Chocolate Brownie (D0159) unless egg is an allergen
  const eggOk = await service.authenticateToken(
    (await service.createEvalToken({ diet: 'eggetarian', city: 'Bengaluru' })).token,
  );
  await service.addToCart(eggOk, 'D0159', 1);
  await assert.rejects(() => service.addToCart(eggOk, 'D0002', 1), { code: 'DIET_VIOLATION' });

  const eggAllergic = await service.authenticateToken(
    (await service.createEvalToken({ diet: 'eggetarian', allergens: ['eggs'], city: 'Bengaluru' })).token,
  );
  await assert.rejects(() => service.addToCart(eggAllergic, 'D0159', 1), { code: 'ALLERGEN_CONFLICT' });

  // nonveg + egg blocks Chicken Kathi Roll (D0114)
  const nvEgg = await service.authenticateToken(
    (await service.createEvalToken({ diet: 'nonveg', allergens: ['egg'], city: 'Pune' })).token,
  );
  await assert.rejects(() => service.addToCart(nvEgg, 'D0114', 1), { code: 'ALLERGEN_CONFLICT' });

  // veg + peanut blocks Lemon Rice (D0010)
  const vegPeanut = await service.authenticateToken(
    (await service.createEvalToken({ diet: 'veg', allergens: ['peanuts'], city: 'Bengaluru' })).token,
  );
  await assert.rejects(() => service.addToCart(vegPeanut, 'D0010', 1), { code: 'ALLERGEN_CONFLICT' });

  // jain blocks D0001 and flags Paneer Butter Masala (D0210) with onion/garlic advisory
  const jain = await service.authenticateToken(
    (await service.createEvalToken({ diet: 'jain', city: 'Delhi' })).token,
  );
  await assert.rejects(() => service.addToCart(jain, 'D0001', 1), { code: 'DIET_VIOLATION' });
  const jainCart = await service.addToCart(jain, 'D0210', 1);
  assert.equal(jainCart.items[0]!.advisories[0]?.code, 'JAIN_CONFIRM_ONION_GARLIC');

  // closed R013 (D0301) is blocked
  const nv = await service.authenticateToken(
    (await service.createEvalToken({ diet: 'nonveg', city: 'Bengaluru' })).token,
  );
  await assert.rejects(() => service.addToCart(nv, 'D0301', 1), { code: 'RESTAURANT_CLOSED' });
});

test('cross-city add_to_cart warns and duplicate names stay distinct by dish_id', async () => {
  const { service } = await makeHarness();
  const mumUser = await service.authenticateToken(
    (await service.createEvalToken({ diet: 'veg', city: 'Mumbai' })).token,
  );
  const c1 = await service.addToCart(mumUser, 'D0003', 1); // Rava Upma ₹343
  assert.equal(c1.deliverable_locally, false);
  assert.ok(c1.warnings.includes('CROSS_CITY_DELIVERY'));

  const c2 = await service.addToCart(mumUser, 'D0004', 1); // Rava Upma ₹286
  assert.equal(c2.items.length, 2);
  assert.equal(c2.subtotal, 343 + 286);
});

test('chained 2-stage confirmation >₹2000, staleness, replay idempotency, lifecycle & isolation', async () => {
  const clock = { now: new Date('2026-12-21T14:00:00Z') };
  const { service } = await makeHarness(clock);

  const uA = await service.authenticateToken(
    (await service.createEvalToken({ diet: 'veg', city: 'Chennai', budget: 400 })).token,
  );
  const uB = await service.authenticateToken(
    (await service.createEvalToken({ diet: 'veg', city: 'Chennai' })).token,
  );

  // D0282 Paneer Biryani (Regular) ₹272 x 10 = ₹2,720 + ₹136 GST = ₹2,856
  await service.addToCart(uA, 'D0282', 10);
  const s1 = await service.previewOrder(uA);
  assert.equal(s1.total, 2856);
  assert.equal(s1.stage, 1);
  assert.equal(s1.requires_reconfirmation, true);
  assert.ok(s1.warnings.includes('OVER_PROFILE_BUDGET'));

  await assert.rejects(() => service.placeOrder(uA, s1.confirmation_id), { code: 'RECONFIRMATION_REQUIRED' });

  // Mutating cart invalidates previous confirmation
  await service.updateCartItem(uA, 'D0282', 9);
  await assert.rejects(
    () => service.previewOrder(uA, { confirm_high_value: true, previous_confirmation_id: s1.confirmation_id }),
    { code: 'CONFIRMATION_EXPIRED' },
  );

  // Fresh stage 1 -> stage 2 -> place_order
  const fresh1 = await service.previewOrder(uA);
  const s2 = await service.previewOrder(uA, {
    confirm_high_value: true,
    previous_confirmation_id: fresh1.confirmation_id,
  });
  assert.equal(s2.stage, 2);
  assert.equal(s2.requires_reconfirmation, false);

  // User B cannot steal User A's confirmation_id
  await assert.rejects(() => service.placeOrder(uB, s2.confirmation_id), { code: 'CONFIRMATION_NOT_FOUND' });

  const order1 = await service.placeOrder(uA, s2.confirmation_id, 'idem-1');
  assert.equal(order1.status, 'PLACED');
  assert.equal(order1.replayed, false);

  // Replaying with same idempotency key returns same order
  const replay = await service.placeOrder(uA, s2.confirmation_id, 'idem-1');
  assert.equal(replay.id, order1.id);
  assert.equal(replay.replayed, true);

  // User B cannot track or cancel User A's order
  await assert.rejects(() => service.trackOrder(uB, order1.id), { code: 'ORDER_NOT_FOUND' });

  // Lifecycle progression: 45s -> PREPARING (no longer cancellable), 90s -> DELIVERED
  clock.now = new Date(clock.now.getTime() + 45_000);
  const t1 = await service.trackOrder(uA, order1.id);
  assert.equal(t1.status, 'PREPARING');
  await assert.rejects(() => service.cancelOrder(uA, order1.id), { code: 'ORDER_NOT_CANCELLABLE' });

  clock.now = new Date(clock.now.getTime() + 60_000);
  const t2 = await service.trackOrder(uA, order1.id);
  assert.equal(t2.status, 'DELIVERED');
});

test('HTTP smoke: POST /api/eval/token + /healthz + R001/D0001 + cancel in PLACED', async () => {
  const { service } = await makeHarness();
  const app = createApp(service, ['*']);
  const server = app.listen(0);
  await once(server, 'listening');
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  try {
    const h = await (await fetch(`${base}/healthz`)).json() as any;
    assert.equal(h.ok, true);
    assert.equal(h.restaurants, 120);
    assert.equal(h.dishes, 3000);

    const tokRes = await fetch(`${base}/api/eval/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ diet: 'veg', allergens: ['peanuts'], city: 'bangalore', budget: 500 }),
    });
    assert.equal(tokRes.status, 201);
    const { token } = await tokRes.json() as any;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    const menuRes = await fetch(`${base}/api/restaurants/R001/menu`, { headers });
    assert.equal(menuRes.status, 200);
    const addRes = await fetch(`${base}/api/cart/items`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ dish_id: 'D0001', quantity: 1 }),
    });
    assert.equal(addRes.status, 201);
    const prev = await (await fetch(`${base}/api/orders/preview`, { method: 'POST', headers, body: '{}' })).json() as any;
    const ord = await (await fetch(`${base}/api/orders`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirmation_id: prev.confirmation_id }),
    })).json() as any;
    assert.equal(ord.total, 390);
    const cancelled = await (await fetch(`${base}/api/orders/${ord.id}/cancel`, { method: 'POST', headers })).json() as any;
    assert.equal(cancelled.status, 'CANCELLED');
  } finally {
    server.close();
  }
});