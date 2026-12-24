import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";
import { CONFIRM_QUESTION } from "@/agent/consent";
import { dishesToShow, textToShow } from "@/components/results";

const dish = (id: string, name: string) => ({ dish_id: id, name });
const search = {
  type: "dynamic-tool", toolName: "search_restaurants", toolCallId: "1", state: "output-available", input: { avoid_allergens: ["soy"] },
  output: { ok: true, data: { restaurants: [
    { name: "Dosa House", matching_dishes: [dish("D1", "Plain Dosa"), dish("D2", "Rava Dosa")] },
    { name: "Curry Co", matching_dishes: [dish("D3", "Dal Makhani")] },
  ] } },
};
const added = { type: "dynamic-tool", toolName: "add_to_cart", toolCallId: "2", state: "output-available", input: {}, output: { ok: true, data: {} } };
const message = (text: string, ...parts: object[]) => ({ id: "m", role: "assistant", parts: [...parts, { type: "text", text }] }) as unknown as UIMessage;
const ids = (m: UIMessage) => dishesToShow(m).map((d) => d.dish_id);

describe("reply text", () => {
  it("shows Markdown lists as plain text", () => {
    expect(textToShow(message("Here:\n\n*   **Idli** from A\n- Dosa - crisp"), 0)).toBe("Here:\n\n• Idli from A\n• Dosa - crisp");
  });
  it("asks the order question once, even if the model copied it", () => {
    const copied = message(CONFIRM_QUESTION, { type: "text", text: `Two dosas, ₹544.\n${CONFIRM_QUESTION}` });
    expect([0, 1].map((i) => textToShow(copied, i))).toEqual(["Two dosas, ₹544.", CONFIRM_QUESTION]);
    expect(textToShow(message(`That is ₹544. ${CONFIRM_QUESTION}`), 0)).toContain(CONFIRM_QUESTION);
  });
});

describe("dish cards", () => {
  it("shows the dishes Genie named", () => expect(ids(message("Try the Rava Dosa from Dosa House.", search))).toEqual(["D2"]));
  it("shows the best from each restaurant if none were named", () => expect(ids(message("Here you go.", search))).toEqual(["D1", "D3"]));
  it("shows none once something is on the ticket", () => expect(ids(message("Added.", search, added))).toEqual([]));
  it("keeps an allergy from the request, so Add cannot lose it", () => expect(dishesToShow(message("Here.", search))[0]?.avoid).toEqual(["soy"]));
});
