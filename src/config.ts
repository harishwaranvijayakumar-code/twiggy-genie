import 'dotenv/config';
import { z } from 'zod';

const optionalNonEmpty = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const boolFlag = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v.trim() === '') return fallback;
      return !['false', '0', 'no', 'off'].includes(v.trim().toLowerCase());
    });

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  DATA_MODE: z.enum(['postgres', 'memory']).default('postgres'),
  DATABASE_URL: optionalNonEmpty,
  TOKEN_TTL_HOURS: z.coerce.number().positive().default(24),
  CONFIRMATION_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  ORDER_STEP_SECONDS: z.coerce.number().int().positive().default(20),
  ALLOWED_ORIGINS: z.string().default('http://localhost:5173,http://localhost:3000'),
  DATA_DIR: z.string().default('data'),
  STATIC_DIR: z.string().default('public'),

  LLM_PROVIDER: z.enum(['auto', 'gemini', 'groq', 'none']).default('auto'),
  GEMINI_API_KEY: optionalNonEmpty,
  GEMINI_MODEL: z.string().default('gemini-3.5-flash-lite'),
  GROQ_API_KEY: optionalNonEmpty,
  GROQ_MODEL: z.string().default('openai/gpt-oss-120b'),
  LLM_TIMEOUT_MS: z.coerce.number().int().positive().default(20_000),
  MAX_AGENT_STEPS: z.coerce.number().int().min(1).max(12).default(7),
  CHAT_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(20),
  WEATHER_ENABLED: boolFlag(true),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export function loadConfig(): AppConfig {
  const parsed = EnvSchema.parse(process.env);
  if (parsed.DATA_MODE === 'postgres' && !parsed.DATABASE_URL) {
    throw new Error('DATABASE_URL is required when DATA_MODE=postgres');
  }
  return parsed;
}