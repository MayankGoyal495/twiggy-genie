import { google } from "@ai-sdk/google";
import type { LanguageModelV4 } from "@ai-sdk/provider";

/**
 * Tried in order. Gemini quotas are counted per model, so when one is used up
 * the next one answers. Override with GENIE_MODELS.
 */
export const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-helium", "gemini-4-hydrogen"];

const COOL_DOWN_MS = 60_000;

function isUnavailable(error: unknown): boolean {
  const status = (error as { statusCode?: number }).statusCode;
  return status === 404 || status === 429 || (status !== undefined && status >= 500);
}

/** One model that is really several: moves to the next when one is rate limited or down. */
export function withFallback(models: readonly LanguageModelV4[]): LanguageModelV4 {
  const primary = models[0];
  if (!primary) throw new Error("At least one model is required");
  const coolingUntil = new Map<LanguageModelV4, number>();

  async function attempt<T>(run: (model: LanguageModelV4) => PromiseLike<T>): Promise<T> {
    const now = Date.now();
    const ready = models.filter((m) => (coolingUntil.get(m) ?? 0) <= now);
    let lastError: unknown;
    for (const model of ready.length > 0 ? ready : models) {
      try {
        return await run(model);
      } catch (error) {
        if (!isUnavailable(error)) throw error;
        coolingUntil.set(model, Date.now() + COOL_DOWN_MS);
        lastError = error;
      }
    }
    throw lastError;
  }

  return {
    specificationVersion: "v4", provider: primary.provider, modelId: primary.modelId, supportedUrls: primary.supportedUrls,
    doGenerate: (options) => attempt((m) => m.doGenerate(options)),
    doStream: (options) => attempt((m) => m.doStream(options)),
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
