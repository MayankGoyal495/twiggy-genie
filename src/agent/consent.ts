import { isTextUIPart, type UIMessage } from "ai";
import type { ToolOutput } from "./tools";

/**
 * Code always writes the last question before an order, so a "yes" can only
 * mean this. If the model asked "want a drink too?", yes must not buy lunch.
 */
export const CONFIRM_QUESTION = "Shall I place this order?";
export const SECOND_CONFIRM_QUESTION = "Are you sure you want me to place it?";

/**
 * Reading a "yes" is done by code, never by the model. Every word must be on
 * this list, so "yes but make it two" or "don't place it" is not consent.
 */
const AGREE = ["yes", "yeah", "yep", "yup", "ok", "okay", "sure", "confirm", "confirmed", "place", "proceed", "haan", "haanji", "ha", "han", "ji", "kardo", "ahead"];
const FILLER = ["please", "pls", "the", "this", "my", "it", "order", "now", "go", "do", "that", "is", "looks", "sounds", "good", "great", "perfect", "fine", "correct", "right", "thanks", "thank", "you", "i", "and", "for", "me", "kar", "karo", "de", "again", "still", "want", "sure"];
const AGREE_WORDS = new Set(AGREE);
const ALLOWED_WORDS = new Set([...AGREE, ...FILLER]);

export function isClearYes(text: string): boolean {
  if (text.includes("?")) return false;
  const words = text.toLowerCase().replace(/[’']/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  return words.length > 0 && words.length <= 10 && words.some((w) => AGREE_WORDS.has(w)) && words.every((w) => ALLOWED_WORDS.has(w));
}

/**
 * The confirmation the user is answering: only one shown in Genie's latest
 * message counts. If the conversation moved on, the order is previewed again.
 */
export function pendingConfirmation(history: readonly UIMessage[]): string | undefined {
  const last = history.at(-1);
  if (last?.role !== "assistant") return undefined;
  const closing = last.parts.findLast(isTextUIPart)?.text.trim() ?? "";
  if (!closing.endsWith(CONFIRM_QUESTION) && !closing.endsWith(SECOND_CONFIRM_QUESTION)) return undefined;
  for (const part of last.parts.toReversed()) {
    if (part.type !== "dynamic-tool" || part.state !== "output-available") continue;
    const output = part.output as ToolOutput;
    if (output.ok && typeof output.data.confirmation_id === "string") return output.data.confirmation_id;
  }
  return undefined;
}
