import type { DynamicToolUIPart } from "ai";
import type { ToolOutput } from "@/agent/tools";
import type { Cart, Order, PlaceResult, SearchResult } from "@/mcp/server";
import { plural, rupees } from "./api";

const HIDDEN_LABELS: Record<string, string> = {
  allergen: "for allergies", diet: "for diet", not_veg: "not veg", closed: "closed", over_price: "over budget", too_slow: "too slow", low_rating: "low rating", spice: "spice level",
};
const WORKING: Record<string, string> = {
  search_restaurants: "Searching restaurants", get_menu: "Reading the menu", add_to_cart: "Updating the ticket", view_cart: "Checking the ticket",
  preview_order: "Running safety checks", place_order: "Placing the order", track_order: "Checking the order", cancel_order: "Cancelling the order",
};

/** "62 allergy, 20 closed": why dishes were left out. */
export const leftOut = (hidden: SearchResult["hidden"]) => Object.entries(hidden).map(([reason, n]) => `${n} ${HIDDEN_LABELS[reason] ?? reason}`).join(", ");

function summarise(name: string, output: ToolOutput): string {
  if (!output.ok && output.error.code === "INVALID_INPUT") return "That step was missing a detail";
  if (!output.ok) return `Refused: ${output.error.message}`;
  switch (name) {
    case "search_restaurants": {
      const { total_dishes, total_restaurants, city, hidden } = output.data as unknown as SearchResult;
      const left = leftOut(hidden);
      return `${plural(total_dishes, "dish", "dishes")} at ${plural(total_restaurants, "place")} in ${city}${left ? `. Left out: ${left}` : ""}`;
    }
    case "get_menu": return `Read the menu of ${(output.data.restaurant as { name: string }).name}`;
    case "add_to_cart":
    case "view_cart": {
      const cart = output.data as unknown as Cart;
      return cart.items.length ? `Ticket: ${cart.items.map((i) => `${i.quantity} × ${i.name}`).join(", ")}, ${rupees(cart.total)}` : "The ticket is empty";
    }
    case "preview_order": return `Safety checks done: ${rupees((output.data as unknown as Cart).total)}`;
    case "place_order": return (output.data as unknown as PlaceResult).status === "PLACED" ? "Order placed" : "Large order, asking once more";
    default: return `Order is ${(output.data as unknown as Order).status.toLowerCase().replaceAll("_", " ")}`;
  }
}

/** One tool call, in words. Open it to see exactly what was sent and returned. */
export function Trace({ part }: { part: DynamicToolUIPart }) {
  const output = part.state === "output-available" ? (part.output as ToolOutput) : undefined;
  const failed = part.state === "output-error" || output?.ok === false;
  return (
    <details className={`trace ${failed ? "trace-refused" : ""}`}>
      <summary>
        <span className="trace-mark" aria-hidden>{failed ? "✕" : output ? "✓" : "·"}</span>
        <span>{output ? summarise(part.toolName, output) : failed ? "That step failed" : `${WORKING[part.toolName] ?? part.toolName}…`}</span>
      </summary>
      <pre>{`${part.toolName}(${JSON.stringify(part.input ?? {})})`}{output ? `\n\n${JSON.stringify(output.ok ? output.data : output.error, null, 2).slice(0, 4000)}` : ""}</pre>
    </details>
  );
}
