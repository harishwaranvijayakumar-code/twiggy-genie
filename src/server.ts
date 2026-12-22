import { resolve } from 'node:path';
import { GenieAgent } from './agent.js';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { loadDataset } from './dataset.js';
import { CommerceService } from './service.js';
import { MemoryStore } from './store/memory.js';
import { PostgresStore } from './store/postgres.js';
import type { CommerceStore } from './types.js';

async function main() {
  const cfg = loadConfig();
  const { restaurants, dishes } = loadDataset(cfg.DATA_DIR);

  let store: CommerceStore;
  if (cfg.DATA_MODE === 'postgres') {
    const pgStore = new PostgresStore(cfg.DATABASE_URL!);
    await pgStore.migrate();
    await pgStore.seedCatalog(restaurants, dishes);
    store = pgStore;
  } else {
    store = new MemoryStore();
    await store.seedCatalog(restaurants, dishes);
  }

  const service = new CommerceService(store, {
    tokenTtlHours: cfg.TOKEN_TTL_HOURS,
    confirmationTtlSeconds: cfg.CONFIRMATION_TTL_SECONDS,
    orderStepSeconds: cfg.ORDER_STEP_SECONDS,
  });

  const agent = new GenieAgent(service, {
    llm: {
      mode: cfg.LLM_PROVIDER,
      geminiApiKey: cfg.GEMINI_API_KEY,
      geminiModel: cfg.GEMINI_MODEL,
      groqApiKey: cfg.GROQ_API_KEY,
      groqModel: cfg.GROQ_MODEL,
      timeoutMs: cfg.LLM_TIMEOUT_MS,
    },
    maxSteps: cfg.MAX_AGENT_STEPS,
    weatherEnabled: cfg.WEATHER_ENABLED,
  });

  const allowedOrigins = cfg.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  const app = createApp(service, allowedOrigins, {
    agent,
    staticDir: resolve(cfg.STATIC_DIR),
    weatherEnabled: cfg.WEATHER_ENABLED,
    chatRateLimitPerMin: cfg.CHAT_RATE_LIMIT_PER_MIN,
  });

  const server = app.listen(cfg.PORT, '0.0.0.0', () => {
    const llm = agent.getProviderStatus();
    console.log(
      `Twiggy Genie (${cfg.DATA_MODE}) on http://localhost:${cfg.PORT} — ` +
        `${restaurants.length} restaurants, ${dishes.length} dishes | LLM chain: [${llm.active_chain.join(' -> ') || 'degraded'}]`,
    );
  });

  const shutdown = async () => {
    server.close();
    await store.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});