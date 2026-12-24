export type LlmProviderName = 'gemini' | 'groq';
export type LlmMode = 'auto' | 'gemini' | 'groq' | 'none';

export interface LlmConfig {
  mode: LlmMode;
  geminiApiKey?: string;
  geminiModel: string;
  groqApiKey?: string;
  groqModel: string;
  timeoutMs: number;
}

export interface AgentToolDef {
  name: string;
  description: string;
  parameters: {
    type: 'object';
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export interface ToolCallRequest {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type CanonicalMessage =
  | { role: 'user'; text: string }
  | {
      role: 'assistant';
      text: string;
      toolCalls: ToolCallRequest[];
      geminiParts?: unknown[]; // Preserves thoughtSignature on Gemini multi-turn tool calls
    }
  | { role: 'tool'; toolCallId: string; name: string; result: unknown };

export interface LlmStepResult {
  provider: LlmProviderName;
  model: string;
  text: string;
  toolCalls: ToolCallRequest[];
  geminiParts?: unknown[];
}

export class LlmExhaustedError extends Error {
  constructor(readonly attempts: { provider: LlmProviderName; status?: number; reason: string }[]) {
    super(`All LLM providers failed: ${attempts.map((a) => `${a.provider}(${a.reason})`).join(', ')}`);
    this.name = 'LlmExhaustedError';
  }
}

export function getConfiguredProviders(cfg: LlmConfig): { provider: LlmProviderName; model: string; apiKey: string }[] {
  if (cfg.mode === 'none') return [];
  const list: { provider: LlmProviderName; model: string; apiKey: string }[] = [];
  if ((cfg.mode === 'auto' || cfg.mode === 'gemini') && cfg.geminiApiKey) {
    list.push({ provider: 'gemini', model: cfg.geminiModel, apiKey: cfg.geminiApiKey });
  }
  if ((cfg.mode === 'auto' || cfg.mode === 'groq') && cfg.groqApiKey) {
    list.push({ provider: 'groq', model: cfg.groqModel, apiKey: cfg.groqApiKey });
  }
  return list;
}

export function getPublicProviderStatus(cfg: LlmConfig) {
  const active = getConfiguredProviders(cfg);
  return {
    mode: cfg.mode,
    gemini_configured: Boolean(cfg.geminiApiKey),
    gemini_model: cfg.geminiApiKey ? cfg.geminiModel : null,
    groq_configured: Boolean(cfg.groqApiKey),
    groq_model: cfg.groqApiKey ? cfg.groqModel : null,
    active_chain: active.map((a) => a.provider),
    degraded_only: active.length === 0,
  };
}

function stripThinkTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function normalizeErrorReason(err: unknown, timeoutMs?: number): string {
  if (timeoutMs !== undefined && err instanceof Error && err.name === 'AbortError') {
    return `timeout after ${timeoutMs}ms`;
  }
  const raw = err instanceof Error ? err.message : String(err);
  return raw.replace(/\s+/g, ' ').trim().slice(0, 300);
}

function toGeminiContents(messages: CanonicalMessage[]) {
  const out: { role: 'user' | 'model'; parts: unknown[] }[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i]!;
    if (m.role === 'user') {
      out.push({ role: 'user', parts: [{ text: m.text }] });
    } else if (m.role === 'assistant') {
      if (m.geminiParts && m.geminiParts.length > 0) {
        out.push({ role: 'model', parts: m.geminiParts });
      } else {
        const parts: unknown[] = [];
        if (m.text) parts.push({ text: m.text });
        for (const tc of m.toolCalls) {
          parts.push({ functionCall: { name: tc.name, args: tc.args } });
        }
        if (parts.length > 0) out.push({ role: 'model', parts });
      }
    } else if (m.role === 'tool') {
      // Batch consecutive tool responses into a single Gemini user content turn
      const parts: unknown[] = [];
      let j = i;
      while (j < messages.length && messages[j]!.role === 'tool') {
        const tm = messages[j] as Extract<CanonicalMessage, { role: 'tool' }>;
        const responseObj =
          tm.result && typeof tm.result === 'object' && !Array.isArray(tm.result)
            ? (tm.result as Record<string, unknown>)
            : { result: tm.result };
        parts.push({ functionResponse: { name: tm.name, response: responseObj } });
        j += 1;
      }
      out.push({ role: 'user', parts });
      i = j - 1;
    }
  }
  return out;
}

async function callGemini(
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: CanonicalMessage[],
  tools: AgentToolDef[],
  timeoutMs: number,
  stepIdx: number,
): Promise<LlmStepResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const body = {
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: toGeminiContents(messages),
      tools: [
        {
          functionDeclarations: tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          })),
        },
      ],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 1024,
      },
    };
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const err = new Error(`HTTP ${res.status}: ${errBody.replace(/\s+/g, ' ').slice(0, 250)}`);
      (err as { status?: number }).status = res.status;
      throw err;
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<Record<string, any>> } }>;
    };
    const parts = json.candidates?.[0]?.content?.parts ?? [];
    const textChunks: string[] = [];
    const toolCalls: ToolCallRequest[] = [];
    parts.forEach((p, idx) => {
      if (typeof p.text === 'string' && !p.thought) textChunks.push(p.text);
      if (p.functionCall?.name) {
        toolCalls.push({
          id: typeof p.functionCall.id === 'string' ? p.functionCall.id : `gem_${stepIdx}_${idx}`,
          name: String(p.functionCall.name),
          args:
            p.functionCall.args && typeof p.functionCall.args === 'object'
              ? (p.functionCall.args as Record<string, unknown>)
              : {},
        });
      }
    });
    return {
      provider: 'gemini',
      model,
      text: stripThinkTags(textChunks.join('')),
      toolCalls,
      geminiParts: parts,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`timeout after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function toOpenAiMessages(systemPrompt: string, messages: CanonicalMessage[]): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [{ role: 'system', content: systemPrompt }];
  for (const m of messages) {
    if (m.role === 'user') {
      out.push({ role: 'user', content: m.text });
    } else if (m.role === 'assistant') {
      const msg: Record<string, unknown> = {
        role: 'assistant',
        content: m.text || null,
      };
      if (m.toolCalls.length > 0) {
        msg.tool_calls = m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.args ?? {}) },
        }));
      }
      out.push(msg);
    } else {
      out.push({
        role: 'tool',
        tool_call_id: m.toolCallId,
        content: JSON.stringify(m.result),
      });
    }
  }
  return out;
}

const GROQ_DROP_KEYS = new Set(['lat', 'lng', 'distance_km', 'open_hours', 'description']);
const GROQ_SLICEABLE_ARRAY_KEYS = new Set(['restaurants', 'dishes']);

function pruneGroqJson(value: unknown, keepFull: boolean, parentKey?: string): unknown {
  if (Array.isArray(value)) {
    const shouldSlice = !keepFull && parentKey !== undefined && GROQ_SLICEABLE_ARRAY_KEYS.has(parentKey) && value.length > 6;
    const sliced = shouldSlice ? value.slice(0, 6) : value;
    return sliced.map((item) => pruneGroqJson(item, keepFull));
  }
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (GROQ_DROP_KEYS.has(k)) continue;
    if (!keepFull && k === 'policy_checks' && Array.isArray(v)) {
      const blocked = v.filter((p) => (p as { status?: string } | null)?.status === 'BLOCKED');
      if (blocked.length > 0) out[k] = blocked;
      continue;
    }
    out[k] = pruneGroqJson(v, keepFull, k);
  }
  return out;
}

function compactMessagesForGroq(msgs: Record<string, unknown>[]): Record<string, unknown>[] {
  const toolIndices: number[] = [];
  msgs.forEach((m, i) => {
    if (m.role === 'tool' && typeof m.content === 'string') toolIndices.push(i);
  });
  const keepFullFrom = toolIndices.length > 2 ? toolIndices[toolIndices.length - 2]! : 0;
  return msgs.map((m, i) => {
    if (m.role !== 'tool' || typeof m.content !== 'string') return m;
    try {
      const parsed = JSON.parse(m.content);
      return { ...m, content: JSON.stringify(pruneGroqJson(parsed, i >= keepFullFrom)) };
    } catch {
      return m;
    }
  });
}

async function callGroq(
  apiKey: string,
  model: string,
  systemPrompt: string,
  messages: CanonicalMessage[],
  tools: AgentToolDef[],
  timeoutMs: number,
  stepIdx: number,
): Promise<LlmStepResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: 1024,
        messages: compactMessagesForGroq(toOpenAiMessages(systemPrompt, messages)),
        tools: tools.map((t) => ({
          type: 'function',
          function: {
            name: t.name,
            description: t.description,
            parameters: t.parameters,
          },
        })),
        tool_choice: 'auto',
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const err = new Error(`HTTP ${res.status}: ${errBody.replace(/\s+/g, ' ').slice(0, 250)}`);
      (err as { status?: number }).status = res.status;
      throw err;
    }
    const json = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
        };
      }>;
    };
    const msg = json.choices?.[0]?.message;
    const rawText = typeof msg?.content === 'string' ? stripThinkTags(msg.content) : '';
    const toolCalls: ToolCallRequest[] = (msg?.tool_calls ?? [])
      .filter((tc) => Boolean(tc.function?.name))
      .map((tc, idx) => {
        let parsed: Record<string, unknown> = {};
        const rawArgs = tc.function?.arguments?.trim();
        if (rawArgs) {
          try {
            const p = JSON.parse(rawArgs);
            if (p && typeof p === 'object' && !Array.isArray(p)) parsed = p as Record<string, unknown>;
          } catch {
            parsed = {};
          }
        }
        return {
          id: tc.id || `grq_${stepIdx}_${idx}`,
          name: tc.function!.name!,
          args: parsed,
        };
      });
    return { provider: 'groq', model, text: rawText, toolCalls };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`timeout after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function runLlmStepWithFailover(params: {
  cfg: LlmConfig;
  systemPrompt: string;
  messages: CanonicalMessage[];
  tools: AgentToolDef[];
  stepIdx: number;
  preferredOrder?: LlmProviderName[];
}): Promise<{ result: LlmStepResult; fallbackUsed: boolean; attempts: { provider: LlmProviderName; status?: number; reason: string }[] }> {
  const configured = getConfiguredProviders(params.cfg);
  if (configured.length === 0) {
    throw new LlmExhaustedError([]);
  }

  const ordered = params.preferredOrder
    ? [...configured].sort(
        (a, b) =>
          (params.preferredOrder!.indexOf(a.provider) === -1 ? 99 : params.preferredOrder!.indexOf(a.provider)) -
          (params.preferredOrder!.indexOf(b.provider) === -1 ? 99 : params.preferredOrder!.indexOf(b.provider)),
      )
    : configured;

  const attempts: { provider: LlmProviderName; status?: number; reason: string }[] = [];
  for (let i = 0; i < ordered.length; i += 1) {
    const p = ordered[i]!;
    try {
      const result =
        p.provider === 'gemini'
          ? await callGemini(p.apiKey, p.model, params.systemPrompt, params.messages, params.tools, params.cfg.timeoutMs, params.stepIdx)
          : await callGroq(p.apiKey, p.model, params.systemPrompt, params.messages, params.tools, params.cfg.timeoutMs, params.stepIdx);
      return { result, fallbackUsed: i > 0, attempts };
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const reason = normalizeErrorReason(err, params.cfg.timeoutMs);
      attempts.push({ provider: p.provider, status, reason });
      console.warn(
        `[llm] step=${params.stepIdx} provider=${p.provider} model=${p.model} failed status=${status ?? 'none'} reason=${reason}`,
      );
    }
  }
  throw new LlmExhaustedError(attempts);
}