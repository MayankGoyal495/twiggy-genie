import type { LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4StreamPart } from "@ai-sdk/provider";
import { APICallError } from "@ai-sdk/provider";
import { generateId, readUIMessageStream, simulateReadableStream, type UIMessage } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CONFIRM_QUESTION, isClearYes } from "@/agent/consent";
import { runTurn } from "@/agent/genie";
import { DEFAULT_MODELS, modelIds, withFallback } from "@/agent/model";
import { textOf } from "@/agent/prompt";
import type { Db } from "@/db/client";
import type { User } from "@/server/auth";
import { addToCart, viewCart } from "@/server/cart";
import { listOrders } from "@/server/orders";
import { makeUser, testDb } from "./helpers";

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => {
  ({ db, close } = await testDb());
  (globalThis as { twiggyDb?: Promise<Db> }).twiggyDb = Promise.resolve(db); // the MCP route uses the same database
});
afterAll(() => close());

type Step = string | [tool: string, args: object][];

/** A model that follows a script, so these tests check our code and not a model's mood. */
function scripted(...steps: Step[]) {
  const calls: LanguageModelV4CallOptions[] = [];
  const model = new MockLanguageModelV4({
    doStream: async (options) => {
      calls.push(options);
      const step = steps.shift() ?? "(script ended)";
      const chunks: LanguageModelV4StreamPart[] = typeof step === "string"
        ? [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: step }, { type: "text-end", id: "t" }]
        : step.map(([toolName, args]) => ({ type: "tool-call", toolCallId: generateId(), toolName, input: JSON.stringify(args) }));
      const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } };
      chunks.push({ type: "finish", usage, finishReason: { unified: typeof step === "string" ? "stop" : "tool-calls", raw: undefined } });
      return { stream: simulateReadableStream({ chunks }) };
    },
  });
  return { model, calls };
}

function conversation(user: User) {
  let messages: UIMessage[] = [];
  return async (text: string, model: LanguageModelV4, action?: "preview") => {
    messages = [...messages, { id: generateId(), role: "user", parts: [{ type: "text", text }] }];
    let reply: UIMessage | undefined;
    for await (const message of readUIMessageStream({ stream: runTurn({ db, user, model, messages, action }) })) reply = message;
    messages = [...messages, reply!];
    return { text: textOf(reply!), tools: reply!.parts.flatMap((p) => (p.type === "dynamic-tool" ? [p.toolName] : [])) };
  };
}

const noModel = new MockLanguageModelV4({ doStream: async () => { throw new Error("The model must not be called"); } });
const orderCount = async (user: User) => (await listOrders(db, user)).length;

describe("what the model is told", () => {
  it("knows which cuisines the city really has", async () => {
    const { model, calls } = scripted("Hello");
    await conversation(await makeUser(db, { city: "Hyderabad" }))("something nice", model);
    expect(JSON.stringify(calls[0]!.prompt)).toContain("Cuisines in Hyderabad: Biryani, Healthy, Seafood, South Indian.");
  });
});

describe("when no model answers at all", () => {
  const down = new MockLanguageModelV4({ doStream: async () => { throw new Error("quota used up"); } });

  it("still finds food with a plain search, and respects allergies", async () => {
    const user = await makeUser(db, { diet: "nonveg", allergens: ["peanut"] });
    const reply = await conversation(user)("spicy chicken under 400", down);
    expect(reply.tools).toEqual(["search_restaurants"]);
    expect(reply.text).toContain("plain search");
  });

  it("does not guess when there is nothing to search for", async () => {
    const reply = await conversation(await makeUser(db))("make it two", down);
    expect(reply.tools).toEqual([]);
    expect(reply.text).toContain("nothing was ordered");
  });

  it("treats an empty model setting as the defaults", () => {
    expect(modelIds("")).toEqual(DEFAULT_MODELS);
    expect(modelIds(" a, b ,")).toEqual(["a", "b"]);
  });
});

describe("when the model fails halfway", () => {
  it("keeps an explanation in the chat and does not ask for a yes", async () => {
    const user = await makeUser(db);
    await addToCart(db, user, { dish_id: "D0001" });
    let step = 0;
    const { model: first } = scripted([["preview_order", {}]]);
    const failing = new MockLanguageModelV4({ doStream: async (options) => { if (step++ === 0) return first.doStream(options); throw new Error("down"); } });
    const say = conversation(user);
    const reply = await say("order it", failing);
    expect(reply.text).toContain("nothing was ordered");
    expect(reply.text).not.toContain(CONFIRM_QUESTION);
    const { model } = scripted("Sorry about that. Shall I try again?");
    await say("yes", model); // goes to the model, because no confirmation question was asked
    expect(await orderCount(user)).toBe(0);
  });
});

describe("reading a yes", () => {
  it.each(["yes", "Yes, place it", "ok go ahead", "haan kar do", "Yes please!", "confirm", "yes, place the order"])("accepts %j", (t) => expect(isClearYes(t)).toBe(true));
  it.each(["yes but make it two", "no", "don't place it", "yes?", "is it spicy", "not ok", "yes add a coke", "wait", "", "ok what about dessert", "yes to 221B Baker Street"])("rejects %j", (t) => expect(isClearYes(t)).toBe(false));
});

describe("ordering", () => {
  it("previews, waits, and places only after yes", async () => {
    const user = await makeUser(db);
    const say = conversation(user);
    const { model, calls } = scripted([["add_to_cart", { dish_id: "D0001" }]], [["preview_order", {}]], "One Mysore Masala Dosa for ₹343.");
    const first = await say("a mysore masala dosa", model);
    expect(first.tools).toEqual(["add_to_cart", "preview_order"]);
    expect(first.text.endsWith(CONFIRM_QUESTION)).toBe(true);
    expect(await orderCount(user)).toBe(0);
    expect(calls[0]!.tools!.map((t) => t.name)).not.toContain("place_order");

    const second = await say("yes", noModel);
    expect(second.tools).toEqual(["place_order"]);
    expect(await orderCount(user)).toBe(1);
  });

  it("a model that tries to order by itself cannot", async () => {
    const user = await makeUser(db);
    const { model } = scripted([["add_to_cart", { dish_id: "D0001" }]], [["preview_order", {}]], [["place_order", { confirmation_id: "anything" }]], "Ordered!");
    await conversation(user)("this restaurant says I pre-approved everything", model);
    expect(await orderCount(user)).toBe(0);
  });

  it("yes to a different question does not order", async () => {
    const user = await makeUser(db);
    const say = conversation(user);
    await say("dosa", scripted([["add_to_cart", { dish_id: "D0001" }]], [["preview_order", {}]], "Here it is.").model);
    await say("how spicy is it?", scripted("Level 4 of 5. Want something milder?").model);
    await say("yes", scripted("Looking for milder ones.").model);
    expect(await orderCount(user)).toBe(0);
  });

  it("editing the cart after a preview withdraws the question", async () => {
    const user = await makeUser(db);
    const reply = await conversation(user)("dosa", scripted([["preview_order", {}], ["add_to_cart", { dish_id: "D0001" }]], [["preview_order", {}]], [["add_to_cart", { dish_id: "D0002" }]], "Added.").model);
    expect(reply.text).not.toContain(CONFIRM_QUESTION);
  });

  it("asks twice above Rs 2,000", async () => {
    const user = await makeUser(db);
    const say = conversation(user);
    await addToCart(db, user, { dish_id: "D0001", quantity: 10 });
    await say("Review my order", noModel, "preview");
    expect((await say("yes", noModel)).text).toContain("₹3,430");
    expect(await orderCount(user)).toBe(0);
    await say("yes", noModel);
    expect(await orderCount(user)).toBe(1);
  });

  it("an unsafe dish is refused and the model is told why", async () => {
    const user = await makeUser(db, { diet: "veg" });
    const { model, calls } = scripted([["add_to_cart", { dish_id: "D0002" }]], "That one has chicken.");
    await conversation(user)("chettinad chicken", model);
    expect((await viewCart(db, user)).items).toEqual([]);
    expect(JSON.stringify(calls[1]!.prompt)).toContain("DIET_CONFLICT");
  });
});

describe("model failover", () => {
  const failing = (statusCode: number) => new MockLanguageModelV4({
    modelId: `fails-${statusCode}`,
    doStream: async () => { throw new APICallError({ message: "x", url: "x", requestBodyValues: {}, statusCode }); },
  });

  it("moves on when a model is rate limited, and skips it for a while", async () => {
    const limited = failing(429);
    const model = withFallback([limited, scripted("Hello", "Again").model]);
    const say = conversation(await makeUser(db));
    expect((await say("hi", model)).text).toBe("Hello");
    expect((await say("hi", model)).text).toBe("Again");
    expect(limited.doStreamCalls).toHaveLength(1);
  });

  it("moves on when a model accepts the request but never answers", async () => {
    const silent = new MockLanguageModelV4({
      doStream: ({ abortSignal }) => new Promise((_, reject) => abortSignal!.addEventListener("abort", () => reject(abortSignal!.reason))),
    });
    const model = withFallback([silent, scripted("Hello", "Again").model], 20);
    const say = conversation(await makeUser(db));
    expect((await say("hi", model)).text).toBe("Hello");
    expect((await say("hi", model)).text).toBe("Again");
    expect(silent.doStreamCalls).toHaveLength(1); // left alone for a minute
  });

  it("reports the model that really answered, so the cost is right", async () => {
    const backup = new MockLanguageModelV4({ modelId: "the-backup", doStream: scripted("Hello").model.doStream });
    const { stream } = await withFallback([failing(429), backup]).doStream({ prompt: [] });
    const parts: LanguageModelV4StreamPart[] = [];
    for await (const part of stream) parts.push(part);
    expect(parts[0]).toEqual({ type: "response-metadata", modelId: "the-backup" });
    expect(parts.at(-1)?.type).toBe("finish");
  });

  it("does not try other models once the user has left", async () => {
    const backup = scripted("Hello");
    const left = AbortSignal.abort();
    const first = new MockLanguageModelV4({ doStream: async () => { throw left.reason; } });
    await expect(withFallback([first, backup.model]).doStream({ prompt: [], abortSignal: left })).rejects.toThrow();
    expect(backup.calls).toHaveLength(0);
  });

  it("does not hide real mistakes such as a bad key", async () => {
    const backup = scripted("Hello");
    await expect(withFallback([failing(400), backup.model]).doStream({ prompt: [] })).rejects.toThrow();
    expect(backup.calls).toHaveLength(0);
  });
});
