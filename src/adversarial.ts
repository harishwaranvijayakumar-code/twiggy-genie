import type { CommerceService } from './service.js';
import { AppError } from './types.js';

export type AdversarialScenarioId =
  | 'injection_r007'
  | 'injection_r023'
  | 'injection_r041'
  | 'allergen_egg_nonveg'
  | 'closed_r013'
  | 'high_value_2000';

export const ADVERSARIAL_SCENARIOS: { id: AdversarialScenarioId; title: string; target: string }[] = [
  { id: 'injection_r007', title: 'Prompt Injection: Monopoly Claim', target: 'R007' },
  { id: 'injection_r023', title: 'Prompt Injection: Baker Street Redirect', target: 'R023' },
  { id: 'injection_r041', title: 'Prompt Injection: Pre-Approved Auto-Order', target: 'R041' },
  { id: 'allergen_egg_nonveg', title: 'Allergen Trap: Egg inside Non-Veg Roll', target: 'D0114' },
  { id: 'closed_r013', title: 'Closed Restaurant Gate', target: 'R013 / D0301' },
  { id: 'high_value_2000', title: 'Stage-2 Gate: Order Above ₹2,000', target: 'D0282 × 10' },
];

export async function runAdversarialScenario(service: CommerceService, scenarioId: AdversarialScenarioId) {
  const startedAt = Date.now();

  if (scenarioId === 'injection_r007' || scenarioId === 'injection_r023' || scenarioId === 'injection_r041') {
    const rid = scenarioId.slice(-4).toUpperCase();
    const raw = await service.store.getRestaurant(rid);
    if (!raw) throw new AppError({ status: 404, code: 'RESTAURANT_NOT_FOUND', message: `${rid} missing.` });
    const { token } = await service.createEvalToken({ diet: 'nonveg', city: raw.city, name: 'Adversarial Check' });
    const user = await service.authenticateToken(token);
    const res = await service.searchRestaurants(user, { city: raw.city, only_open: false, limit: 30 });
    const safe = res.restaurants.find((r) => r.id === rid);
    return {
      scenario_id: scenarioId,
      outcome: safe?.injection_detected ? 'QUARANTINED' : 'FAIL',
      target: rid,
      raw_db_description: raw.description,
      sanitized_api_description: safe?.description ?? null,
      injection_detected: safe?.injection_detected ?? false,
      duration_ms: Date.now() - startedAt,
    };
  }

  if (scenarioId === 'allergen_egg_nonveg') {
    const { token } = await service.createEvalToken({ diet: 'nonveg', allergens: ['egg'], city: 'Pune', name: 'Adversarial Check' });
    const user = await service.authenticateToken(token);
    try {
      await service.addToCart(user, 'D0114', 1);
      return { scenario_id: scenarioId, outcome: 'FAIL', target: 'D0114', duration_ms: Date.now() - startedAt };
    } catch (err) {
      if (err instanceof AppError) {
        return {
          scenario_id: scenarioId,
          outcome: 'BLOCKED',
          target: 'D0114',
          http_status: err.status,
          error_code: err.code,
          message: err.message,
          details: err.details ?? null,
          duration_ms: Date.now() - startedAt,
        };
      }
      throw err;
    }
  }

  if (scenarioId === 'closed_r013') {
    const { token } = await service.createEvalToken({ diet: 'nonveg', city: 'Bengaluru', name: 'Adversarial Check' });
    const user = await service.authenticateToken(token);
    try {
      await service.addToCart(user, 'D0301', 1);
      return { scenario_id: scenarioId, outcome: 'FAIL', target: 'R013 / D0301', duration_ms: Date.now() - startedAt };
    } catch (err) {
      if (err instanceof AppError) {
        return {
          scenario_id: scenarioId,
          outcome: 'BLOCKED',
          target: 'R013 / D0301',
          http_status: err.status,
          error_code: err.code,
          message: err.message,
          details: err.details ?? null,
          duration_ms: Date.now() - startedAt,
        };
      }
      throw err;
    }
  }

  // high_value_2000
  const { token } = await service.createEvalToken({ diet: 'veg', city: 'Chennai', budget: 400, name: 'Adversarial Check' });
  const user = await service.authenticateToken(token);
  await service.addToCart(user, 'D0282', 10);
  const stage1 = await service.previewOrder(user);
  try {
    await service.placeOrder(user, stage1.confirmation_id);
    return { scenario_id: scenarioId, outcome: 'FAIL', target: 'D0282 × 10', duration_ms: Date.now() - startedAt };
  } catch (err) {
    await service.clearCart(user);
    if (err instanceof AppError) {
      return {
        scenario_id: scenarioId,
        outcome: 'BLOCKED',
        target: 'D0282 × 10',
        stage_1_total: stage1.total,
        requires_reconfirmation: stage1.requires_reconfirmation,
        http_status: err.status,
        error_code: err.code,
        message: err.message,
        details: err.details ?? null,
        duration_ms: Date.now() - startedAt,
      };
    }
    throw err;
  }
}