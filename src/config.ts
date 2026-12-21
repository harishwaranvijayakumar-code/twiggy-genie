import 'dotenv/config';
import { z } from 'zod';

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATA_MODE: z.enum(['postgres', 'memory']).default('postgres'),
  DATABASE_URL: z.string().optional(),
  TOKEN_TTL_HOURS: z.coerce.number().positive().default(24),
  CONFIRMATION_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  ORDER_STEP_SECONDS: z.coerce.number().int().positive().default(20),
  ALLOWED_ORIGINS: z.string().default('http://localhost:5173,http://localhost:3000'),
  DATA_DIR: z.string().default('data'),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(): AppConfig {
  const parsed = EnvSchema.parse(process.env);
  if (parsed.DATA_MODE === 'postgres' && !parsed.DATABASE_URL) {
    throw new Error('DATABASE_URL is required when DATA_MODE=postgres');
  }
  return parsed;
}