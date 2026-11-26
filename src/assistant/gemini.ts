import { functionDeclarations, runTool, type ToolContext } from './tools';

export type AssistantErrorKind = 'missing_key' | 'invalid_key' | 'quota' | 'network' | 'unavailable' | 'model' | 'api';
export class AssistantError extends Error {
  constructor(
    readonly kind: AssistantErrorKind,
    message: string,
  ) {
    super(message);
    this.name = 'AssistantError';
  }
}

export interface ToolCallRecord {
  name: string;
  args: Record<string, unknown>;
  result: unknown;
}
export interface AssistantReply {
  text: string;
  calls: ToolCallRecord[];

  guarded: boolean;
}

export const NO_DATA_REPLY = "Sorry, I can't answer that from the order data.";

const SYSTEM = `You are a sales assistant for a breakfast shop. Answer ONLY using the provided tools.
Always call a tool before answering. Money is BDT. Dates are Asia/Dhaka (YYYY-MM-DD).
If the question cannot be answered from order data, call explainUnavailable.`;

interface Part {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  [k: string]: unknown;
}
interface Content {
  role: 'user' | 'model';
  parts: Part[];
}

export interface AskOptions {
  apiKey?: string;
  model?: string;
  /** Models to try in order when one is out of quota (429) or unavailable (404). Defaults to the primary model plus fallbacks. */
  models?: string[];
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  maxTurns?: number;

  retryDelayMs?: number;
}

export async function askAssistant(question: string, getContext: () => ToolContext, opts: AskOptions = {}): Promise<AssistantReply> {
  const apiKey = opts.apiKey ?? (import.meta.env.VITE_GEMINI_API_KEY as string | undefined);
  const primary = opts.model ?? ((import.meta.env.VITE_GEMINI_MODEL as string | undefined) || 'gemini-flash-latest');
  const fallbackEnv = (import.meta.env.VITE_GEMINI_FALLBACK_MODELS as string | undefined) ?? 'gemini-3.5-flash-lite';
  const models = opts.models ?? [...new Set([primary, ...fallbackEnv.split(',').map((m) => m.trim()).filter(Boolean)])];
  let modelIdx = 0; // stays on the model that last worked for the rest of this question
  const fetchFn = opts.fetchFn ?? fetch;
  if (!apiKey) throw new AssistantError('missing_key', 'Gemini API key missing: set VITE_GEMINI_API_KEY in .env.local');

  const urlFor = (m: string) => `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`;
  const contents: Content[] = [{ role: 'user', parts: [{ text: question }] }];
  const calls: ToolCallRecord[] = [];

  for (let turn = 0; turn < (opts.maxTurns ?? 5); turn++) {
    const send = async (): Promise<Response> => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 20_000);
      try {
        return await fetchFn(urlFor(models[modelIdx]!), {
          signal: ctrl.signal,
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM }] }, contents, tools: [{ functionDeclarations }] }),
        });
      } catch {
        if (ctrl.signal.aborted) throw new AssistantError('network', 'Gemini did not respond in time. Please try again.');
        throw new AssistantError('network', 'Network error while contacting Gemini.');
      } finally {
        clearTimeout(timer);
      }
    };
    let res = await send();

    if (res.status === 503) {
      await new Promise((r) => setTimeout(r, opts.retryDelayMs ?? 1500));
      res = await send();
    }
    // Out of quota (429) or model not available (404): move on to the next model instead of failing.
    while ((res.status === 429 || res.status === 404) && modelIdx < models.length - 1) {
      modelIdx++;
      res = await send();
    }
    const json = (await res.json().catch(() => ({}))) as {
      candidates?: { content?: Content }[];
      error?: { message?: string; status?: string; details?: { reason?: string }[] };
    };
    if (!res.ok) throw toError(res.status, json.error, models[modelIdx]!);

    const content = json.candidates?.[0]?.content;
    const parts = content?.parts ?? [];
    const fnCalls = parts.filter((p) => p.functionCall).map((p) => p.functionCall!);

    if (fnCalls.length === 0) {
      const text = parts.map((p) => p.text ?? '').join('').trim();

      if (calls.length === 0) return { text: NO_DATA_REPLY, calls, guarded: true };
      return { text: text || NO_DATA_REPLY, calls, guarded: false };
    }

    const ctx = getContext();
    contents.push({ role: 'model', parts });
    const responses: Part[] = fnCalls.map((fc) => {
      const args = fc.args ?? {};
      const result = runTool(fc.name, args, ctx);
      calls.push({ name: fc.name, args, result });
      return { functionResponse: { name: fc.name, response: { result } } };
    });
    contents.push({ role: 'user', parts: responses });
  }
  throw new AssistantError('api', 'The assistant did not finish answering.');
}

function toError(status: number, err: { message?: string; status?: string; details?: { reason?: string }[] } | undefined, model: string): AssistantError {
  const msg = err?.message ?? `HTTP ${status}`;
  if (status === 503) return new AssistantError('unavailable', 'Gemini is busy right now (503). Please try again in a moment.');
  if (status === 404) {
    return new AssistantError(
      'model',
      `Gemini model "${model}" is not available (${msg}). Set VITE_GEMINI_MODEL in .env.local (e.g. gemini-3.8-flash) and restart the dev server.`,
    );
  }
  const keyInvalid = err?.details?.some((d) => d.reason === 'API_KEY_INVALID') || /api key/i.test(msg);
  if (status === 401 || status === 403 || (status === 400 && keyInvalid)) return new AssistantError('invalid_key', `Gemini API key rejected: ${msg}`);
  if (status === 429) return new AssistantError('quota', 'Gemini quota exceeded, try again later.');
  return new AssistantError('api', `Gemini error: ${msg}`);
}
