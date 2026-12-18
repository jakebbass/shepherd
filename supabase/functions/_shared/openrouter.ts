// OpenRouter client shared by Refuge and the Wall's pre-post check: one key
// covers transcription, embeddings and the chat models. Models are
// env-configurable so the Claude Haiku 5.5 vs OpenAI side-by-side test is a
// secret change, not a deploy.

const BASE = 'https://openrouter.ai/api/v1';

export const models = {
  transcribe: Deno.env.get('REFUGE_TRANSCRIBE_MODEL') ?? 'openai/gpt-4o-mini-transcribe',
  embed: Deno.env.get('REFUGE_EMBED_MODEL') ?? 'openai/text-embedding-3-small',
  triage: Deno.env.get('REFUGE_TRIAGE_MODEL') ?? 'anthropic/claude-haiku-5.5',
  prayer: Deno.env.get('REFUGE_PRAYER_MODEL') ?? 'anthropic/claude-haiku-5.5',
  wallCheck: Deno.env.get('WALL_CHECK_MODEL') ?? 'anthropic/claude-haiku-5.5',
};

// Burdens and posts can include health information. Only route to providers
// that don't keep prompts for training.
const provider = { data_collection: 'deny' };

export class OpenRouterError extends Error {
  constructor(public step: string, public status: number, detail: string) {
    super(`${step} failed (${status}): ${detail.slice(0, 300)}`);
  }
}

async function post(step: string, path: string, body: unknown, timeoutMs: number) {
  const key = Deno.env.get('OPENROUTER_API_KEY');
  if (!key) throw new OpenRouterError(step, 0, 'OPENROUTER_API_KEY is not set');
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      'X-Title': 'Shepherd',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) throw new OpenRouterError(step, res.status, text);
  try {
    return JSON.parse(text);
  } catch {
    throw new OpenRouterError(step, res.status, 'response was not JSON');
  }
}

export async function transcribe(audioBase64: string, format: string): Promise<string> {
  const out = await post(
    'transcription',
    '/audio/transcriptions',
    { model: models.transcribe, input_audio: { data: audioBase64, format }, language: 'en', provider },
    60_000,
  );
  return String(out.text ?? '').trim();
}

export async function embed(input: string): Promise<number[]> {
  const out = await post('embedding', '/embeddings', { model: models.embed, input, dimensions: 1536, provider }, 20_000);
  const v = out.data?.[0]?.embedding;
  if (!Array.isArray(v) || v.length !== 1536) throw new OpenRouterError('embedding', 200, 'unexpected embedding shape');
  return v;
}

export async function embedMany(input: string[]): Promise<number[][]> {
  const out = await post('embedding', '/embeddings', { model: models.embed, input, dimensions: 1536, provider }, 60_000);
  const data = [...(out.data ?? [])].sort((a: { index: number }, b: { index: number }) => a.index - b.index);
  const vectors = data.map((d: { embedding: number[] }) => d.embedding);
  if (vectors.length !== input.length || vectors.some((v: number[]) => !Array.isArray(v) || v.length !== 1536)) {
    throw new OpenRouterError('embedding', 200, 'unexpected embedding shape');
  }
  return vectors;
}

/** Chat completion that must answer with a JSON object. */
export async function chatJson<T>(
  step: string,
  model: string,
  messages: { role: string; content: string }[],
  schema: { name: string; strict: boolean; schema: unknown },
  maxTokens: number,
): Promise<T> {
  const out = await post(
    step,
    '/chat/completions',
    {
      model,
      messages,
      max_tokens: maxTokens,
      temperature: 0.4,
      response_format: { type: 'json_schema', json_schema: schema },
      provider,
    },
    30_000,
  );
  const raw = String(out.choices?.[0]?.message?.content ?? '');
  // Some providers wrap JSON in a code fence even when asked not to.
  const json = raw.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  try {
    return JSON.parse(json) as T;
  } catch {
    throw new OpenRouterError(step, 200, `model did not answer with JSON: ${raw.slice(0, 120)}`);
  }
}
