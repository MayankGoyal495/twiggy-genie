import { google } from "@ai-sdk/google";
import type { LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4StreamPart } from "@ai-sdk/provider";

/**
 * Tried in order. Gemini quotas are counted per model, so when one is used up
 * the next one answers. Override with GENIE_MODELS.
 */
export const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-4-hydrogen"];

const COOL_DOWN_MS = 60_000;
/** Healthy models start answering in 1 to 5 seconds. A stalled one can stay silent for over a minute. */
const START_WITHIN_MS = 8_000;

function isUnavailable(error: unknown): boolean {
  const status = (error as { statusCode?: number }).statusCode;
  return status === 404 || status === 429 || (status !== undefined && status >= 500);
}

/** Google does not say which model answered. Without this, every fallback reply would be counted and priced as the first model. */
function labelled(stream: ReadableStream<LanguageModelV4StreamPart>, modelId: string) {
  return stream.pipeThrough(new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
    start: (controller) => controller.enqueue({ type: "response-metadata", modelId }),
  }));
}

/** One model that is really several: moves to the next when one is rate limited, down or silent. */
export function withFallback(models: readonly LanguageModelV4[], startWithinMs = START_WITHIN_MS): LanguageModelV4 {
  const primary = models[0];
  if (!primary) throw new Error("At least one model is required");
  const coolingUntil = new Map<LanguageModelV4, number>();

  async function attempt<T>(options: LanguageModelV4CallOptions, run: (model: LanguageModelV4, options: LanguageModelV4CallOptions) => PromiseLike<T>): Promise<T> {
    const now = Date.now();
    const ready = models.filter((m) => (coolingUntil.get(m) ?? 0) <= now);
    let lastError: unknown;
    for (const model of ready.length > 0 ? ready : models) {
      // Only the start is timed. Once a model is answering, it may take as long as it needs.
      const silent = new AbortController();
      const timer = setTimeout(() => silent.abort(new Error(`${model.modelId} did not start answering in time`)), startWithinMs);
      const signals = [silent.signal, options.abortSignal].filter((signal) => signal !== undefined);
      try {
        return await run(model, { ...options, abortSignal: AbortSignal.any(signals) });
      } catch (error) {
        const userLeft = options.abortSignal?.aborted;
        if (userLeft || !(silent.signal.aborted || isUnavailable(error))) throw error;
        console.warn(`${model.modelId} is resting for a minute: ${silent.signal.aborted ? "no answer in time" : (error as { statusCode?: number }).statusCode}`);
        coolingUntil.set(model, Date.now() + COOL_DOWN_MS);
        lastError = error;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError;
  }

  return {
    specificationVersion: "v4", provider: primary.provider, modelId: primary.modelId, supportedUrls: primary.supportedUrls,
    doGenerate: (options) => attempt(options, (m, o) => m.doGenerate(o)),
    doStream: (options) => attempt(options, async (m, o) => {
      const result = await m.doStream(o);
      return { ...result, stream: labelled(result.stream, m.modelId) };
    }),
  };
}

/** An empty setting, as in a copied .env.example, means the defaults. */
export function modelIds(setting = ""): string[] {
  const ids = setting.split(",").map((id) => id.trim()).filter(Boolean);
  return ids.length > 0 ? ids : DEFAULT_MODELS;
}

let genieModel: LanguageModelV4 | undefined;

export function getGenieModel(): LanguageModelV4 {
  genieModel ??= withFallback(modelIds(process.env.GENIE_MODELS).map((id) => google(id)));
  return genieModel;
}
