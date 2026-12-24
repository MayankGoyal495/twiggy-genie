import type { LanguageModelV4 } from "@ai-sdk/provider";
import { createUIMessageStream, generateId, isStepCount, streamText, toUIMessageStream, type UIMessage, type UIMessageStreamWriter } from "ai";
import type { Db } from "@/db/client";
import type { PlaceResult, Preview, SearchResult, ToolName } from "@/mcp/server";
import { rupees } from "@/domain/money";
import type { User } from "@/server/auth";
import { viewCart } from "@/server/cart";
import { cuisinesIn } from "@/server/catalog";
import { CONFIRM_QUESTION, isClearYes, pendingConfirmation, SECOND_CONFIRM_QUESTION } from "./consent";
import { plainFilters } from "./plain-search";
import { instructions, textOf, toModelHistory } from "./prompt";
import { connectTools, type ToolOutput } from "./tools";

const MAX_STEPS = 8;

export interface Usage { modelId: string; inputTokens: number; outputTokens: number }

interface TurnInput {
  db: Db;
  user: User;
  model: LanguageModelV4;
  /** Saved messages, ending with the user's new one. */
  messages: UIMessage[];
  /** Set by the Review button, which works without a model. */
  action?: "preview";
  abortSignal?: AbortSignal;
  onUsage?: (usage: Usage) => void;
  /** The user gets a friendly sentence instead. Logs and evals need the real reason. */
  onModelError?: (error: unknown) => void;
  onEnd?: (messages: UIMessage[]) => Promise<void> | void;
}

/**
 * One turn of conversation. Code handles the two steps that commit the user
 * (reviewing by button, and saying yes). The model handles everything else.
 */
export function runTurn({ db, user, model, messages, action, abortSignal, onUsage, onModelError, onEnd }: TurnInput) {
  return createUIMessageStream({
    originalMessages: messages,
    generateId,
    onError: friendlyError,
    onEnd: ({ messages: all }) => onEnd?.(all),
    async execute({ writer }) {
      const history = messages.slice(0, -1);
      const text = textOf(messages.at(-1)!);
      const tools = await connectTools(db, user);
      const callVisibly = async (name: ToolName, input: object) => {
        const toolCallId = generateId();
        writer.write({ type: "tool-input-available", toolCallId, toolName: name, input, dynamic: true });
        const output = await tools.call(name, input);
        writer.write({ type: "tool-output-available", toolCallId, output, dynamic: true });
        return output;
      };

      try {
        writer.write({ type: "start" });
        const confirmationId = pendingConfirmation(history);
        if (action === "preview") return say(writer, previewReply(await callVisibly("preview_order", {})));
        if (confirmationId && isClearYes(text)) return say(writer, placeReply(await callVisibly("place_order", { confirmation_id: confirmationId })));

        const lastReply = history.at(-1);
        const justAsked = lastReply?.role === "assistant" && !confirmationId && textOf(lastReply).endsWith("?");
        const result = streamText({
          model,
          instructions: instructions(user, await viewCart(db, user), await cuisinesIn(db, user.city), justAsked),
          messages: toModelHistory(messages),
          tools: tools.forModel,
          stopWhen: isStepCount(MAX_STEPS),
          maxRetries: 1,
          abortSignal,
          providerOptions: { google: { thinkingConfig: { thinkingLevel: "low" } } },
          onStepEnd: ({ usage, response }) => onUsage?.({ modelId: response.modelId, inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0 }),
          onError: ({ error }) => { console.error("Model call failed:", error instanceof Error ? error.message : error); onModelError?.(error); },
        });
        // Read here instead of merging, so the tools stay connected until the model is done.
        let failure: string | undefined;
        let usedTools = false;
        for await (const chunk of toUIMessageStream({ stream: result.stream, sendStart: false, onError: friendlyError })) {
          if (chunk.type === "tool-input-available") usedTools = true;
          if (chunk.type === "error") failure = chunk.errorText;
          else writer.write(chunk);
        }
        if (failure !== undefined) {
          // Said as normal text, so it is saved with the chat and still there after a reload.
          const filters = usedTools ? undefined : await plainFilters(db, text);
          return say(writer, filters ? plainReply(await callVisibly("search_restaurants", filters)) : failure);
        }
        if (tools.previewIsCurrent()) say(writer, CONFIRM_QUESTION);
      } finally {
        await tools.close();
      }
    },
  });
}

function say(writer: UIMessageStreamWriter, text: string) {
  const id = generateId();
  writer.write({ type: "text-start", id });
  writer.write({ type: "text-delta", id, delta: text });
  writer.write({ type: "text-end", id });
}

function previewReply(output: ToolOutput): string {
  if (!output.ok) return output.error.message;
  const { total, restaurant, eta_minutes } = output.data as unknown as Preview;
  return `That is ${rupees(total)} from ${restaurant?.name}, arriving in about ${eta_minutes} minutes. ${CONFIRM_QUESTION}`;
}

function placeReply(output: ToolOutput): string {
  if (!output.ok) return `I did not place it. ${output.error.message}`;
  const { status, order, total } = output.data as unknown as PlaceResult;
  if (status === "NEEDS_SECOND_CONFIRMATION") return `This is a large order: ${rupees(total)}. Nothing is ordered yet. ${SECOND_CONFIRM_QUESTION}`;
  return `Done. ${order!.restaurant} has your order, and it should reach you in about ${order!.eta_minutes} minutes. I'll keep the status updated here.`;
}

function plainReply(output: ToolOutput): string {
  const found = output.ok && (output.data as unknown as SearchResult).total_dishes > 0;
  return found ? "I can't chat right now, so this is a plain search. Tap Add on anything you like." : "I can't chat right now, and a plain search found nothing for that. Try a dish name or a higher price.";
}

function friendlyError(error: unknown): string {
  const status = (error as { statusCode?: number })?.statusCode ?? (error as { lastError?: { statusCode?: number } })?.lastError?.statusCode;
  return status === 429
    ? "I'm getting too many requests right now. Your cart is safe, and you can still review and place it from the ticket. Please try again in a minute."
    : "I couldn't finish that. Your cart is safe and nothing was ordered. Please try again.";
}
