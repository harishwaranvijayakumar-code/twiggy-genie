import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { normalizeAllergens } from './domain.js';
import type { Dish, Restaurant } from './types.js';

const RestaurantSchema = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  city: z.enum(['Bengaluru', 'Chennai', 'Delhi', 'Hyderabad', 'Mumbai', 'Pune']),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number().finite(),
  lng: z.number().finite(),
  rating: z.number().min(0).max(5),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

// NOTE: spice_level allows 0 because 430 dataset items (desserts/salads/rice) have spice_level: 0
const DishSchema = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string().regex(/^R\d{3}$/),
  name: z.string().min(1),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number().min(0).max(5),
});

export function loadDataset(dataDir: string): { restaurants: Restaurant[]; dishes: Dish[] } {
  const rawRest = JSON.parse(readFileSync(join(dataDir, 'restaurants.json'), 'utf8'));
  const rawDishes = JSON.parse(readFileSync(join(dataDir, 'dishes.json'), 'utf8'));

  const restaurants = z.array(RestaurantSchema).parse(rawRest);
  const restIds = new Set(restaurants.map((r) => r.id));

  const dishes = z.array(DishSchema).parse(rawDishes).map((d) => {
    if (!restIds.has(d.restaurant_id)) {
      throw new Error(`Dish ${d.id} references unknown restaurant ${d.restaurant_id}`);
    }
    return { ...d, allergens: normalizeAllergens(d.allergens) };
  });

  return { restaurants, dishes };
}