import { isDynamicToolUIPart, isTextUIPart, type UIMessage } from "ai";
import { CONFIRM_QUESTION } from "@/agent/consent";
import type { ToolOutput } from "@/agent/tools";
import type { SearchResult } from "@/mcp/server";
import type { DishInfo } from "./Dish";

/** The chat shows plain text, so Markdown marks are tidied away. The app adds the order question itself, so a copy by the model is dropped. */
export function textToShow({ parts }: UIMessage, index: number): string {
  const part = parts[index], closing = parts.at(-1);
  if (!part || !isTextUIPart(part)) return "";
  const isCopy = part !== closing && closing !== undefined && isTextUIPart(closing) && closing.text === CONFIRM_QUESTION;
  return (isCopy ? part.text.replace(CONFIRM_QUESTION, "") : part.text).replaceAll("**", "").replace(/^[ \t]*[*-][ \t]+/gm, "• ").trim();
}

/** Successful tool results in a message, newest first. */
export function results(message: UIMessage | undefined) {
  return (message?.parts ?? []).filter(isDynamicToolUIPart).toReversed().flatMap((part) => {
    const output = part.state === "output-available" ? (part.output as ToolOutput) : undefined;
    return output?.ok ? [{ tool: part.toolName, input: part.input, data: output.data }] : [];
  });
}

type ShownDish = DishInfo & { restaurant: string; avoid: string[] };

/**
 * Dishes to show as cards under a reply: the ones Genie named, or else the best
 * from each restaurant. None if Genie already put something on the ticket.
 * Each card remembers allergies mentioned in that request, so adding it keeps them.
 */
export function dishesToShow(message: UIMessage): ShownDish[] {
  const done = results(message);
  if (done.some((r) => r.tool === "add_to_cart")) return [];
  const found = done.filter((r) => r.tool === "search_restaurants").flatMap((search) => {
    const avoid = (search.input as { avoid_allergens?: string[] }).avoid_allergens ?? [];
    return (search.data as unknown as SearchResult).restaurants.map((r) => r.matching_dishes.map((dish) => ({ ...dish, restaurant: r.name, avoid })));
  });
  const reply = message.parts.filter(isTextUIPart).map((p) => p.text).join(" ");
  const named = found.flat().filter((d) => reply.includes(d.name) && reply.includes(d.restaurant));
  const chosen = named.length > 0 ? named : found.flatMap((dishes) => dishes.slice(0, 1));
  return [...new Map(chosen.map((d) => [d.dish_id, d])).values()].slice(0, 3);
}
