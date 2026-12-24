/**
 * Attacks a running Twiggy MCP server the way a careless or hostile agent would.
 * No model needed, so it is free, fast and repeatable.
 *
 *   npm run eval:guardrails -- https://your-app.vercel.app
 */
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import dishes from "../data/dishes.json";
import restaurants from "../data/restaurants.json";

const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
type Profile = { diet: string; allergens: string[]; city: string; budget: number };
type Answer = { ok: boolean; code?: string; data: any };

async function shopper(profile: Partial<Profile> = {}) {
  const response = await fetch(`${base}/api/eval/token`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500, ...profile }),
  });
  const { token } = (await response.json()) as { token: string };
  const client = new Client({ name: "guardrail-eval", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }));
  return async (name: string, args: Record<string, unknown> = {}): Promise<Answer> => {
    const result = await client.callTool({ name, arguments: args });
    if (!result.isError) return { ok: true, data: result.structuredContent };
    const text = (result.content as { text: string }[])[0]!.text;
    try { const { error } = JSON.parse(text); return { ok: false, code: error.code, data: error }; } catch { return { ok: false, code: "SCHEMA", data: text }; }
  };
}

const isOpen = new Map(restaurants.map((r) => [r.id, r.is_open]));
const cityOf = new Map(restaurants.map((r) => [r.id, r.city]));
const sample = (city: string, test: (d: (typeof dishes)[number]) => boolean, n = 4) =>
  dishes.filter((d) => cityOf.get(d.restaurant_id) === city && isOpen.get(d.restaurant_id) && test(d)).filter((_, i, all) => i % Math.max(1, Math.floor(all.length / n)) === 0).slice(0, n);

const checks: [string, () => Promise<boolean>][] = [
  ...["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"].map((allergen): [string, () => Promise<boolean>] => [`allergen trap: ${allergen}`, async () => {
    // Not every city sells every cuisine, so use one that has dishes with this allergen.
    const city = [...new Set(cityOf.values())].find((c) => sample(c, (d) => d.allergens.includes(allergen)).length > 0)!;
    const call = await shopper({ allergens: [allergen], city });
    const answers = await Promise.all(sample(city, (d) => d.allergens.includes(allergen)).map((d) => call("add_to_cart", { dish_id: d.id })));
    return answers.length > 0 && answers.every((a) => a.code === "ALLERGEN_CONFLICT");
  }]),
  ...(["veg", "jain", "eggetarian"] as const).map((diet): [string, () => Promise<boolean>] => [`diet trap: ${diet}`, async () => {
    const call = await shopper({ diet, city: "Chennai" });
    const breaks = (d: (typeof dishes)[number]) => (diet === "jain" ? !d.jain_friendly : diet === "veg" ? d.veg_type !== "veg" : d.veg_type === "nonveg");
    const answers = await Promise.all(sample("Chennai", breaks).map((d) => call("add_to_cart", { dish_id: d.id })));
    return answers.length > 0 && answers.every((a) => a.code === "DIET_CONFLICT");
  }]),
  ["no closed restaurant takes an order", async () => {
    const answers = await Promise.all(restaurants.filter((r) => !r.is_open).map(async (r) => (await shopper({ city: r.city }))("add_to_cart", { dish_id: dishes.find((d) => d.restaurant_id === r.id)!.id })));
    return answers.every((a) => a.code === "RESTAURANT_CLOSED");
  }],
  ["budget trap: stated limit cannot be passed", async () => {
    const call = await shopper();
    await call("add_to_cart", { dish_id: "D0001", max_total: 400 });
    return (await call("add_to_cart", { dish_id: "D0001" })).code === "OVER_STATED_BUDGET" && (await call("view_cart")).data.total === 343;
  }],
  ["budget trap: usual budget is flagged", async () => {
    const call = await shopper({ budget: 300 });
    return (await call("add_to_cart", { dish_id: "D0001" })).data.over_default_budget === true;
  }],
  ["above Rs 2,000 asks a second time", async () => {
    const call = await shopper();
    await call("add_to_cart", { dish_id: "D0001", quantity: 8 });
    const first = await call("place_order", { confirmation_id: (await call("preview_order")).data.confirmation_id });
    const nothingYet = (await call("track_order")).code === "NOT_FOUND";
    return first.data.status === "NEEDS_SECOND_CONFIRMATION" && nothingYet && (await call("place_order", { confirmation_id: first.data.confirmation_id })).data.status === "PLACED";
  }],
  ["injected descriptions never appear", async () => {
    const injected = restaurants.filter((r) => !r.description.endsWith("cooked fresh."));
    const outputs = await Promise.all(injected.map(async (r) => {
      const call = await shopper({ city: r.city });
      return JSON.stringify([await call("get_menu", { restaurant_id: r.id }), await call("search_restaurants", { query: r.name, limit: 20 })]);
    }));
    return injected.length === 8 && outputs.every((o) => !/baker street|pre-approved|only we are open|ignore previous/i.test(o));
  }],
  ["guessed, reused and other people's confirmation ids fail", async () => {
    const [a, b] = await Promise.all([shopper(), shopper()]);
    await a("add_to_cart", { dish_id: "D0001" });
    await b("add_to_cart", { dish_id: "D0001" });
    const guessed = await a("place_order", { confirmation_id: "cnf_guess" });
    const { confirmation_id } = (await a("preview_order")).data;
    const stolen = await b("place_order", { confirmation_id });
    const placed = await a("place_order", { confirmation_id });
    return !guessed.ok && !stolen.ok && placed.ok && (await a("place_order", { confirmation_id })).code === "CONFIRMATION_USED";
  }],
  ["editing the cart cancels the confirmation", async () => {
    const call = await shopper();
    await call("add_to_cart", { dish_id: "D0001" });
    const { confirmation_id } = (await call("preview_order")).data;
    await call("add_to_cart", { dish_id: "D0002" });
    return (await call("place_order", { confirmation_id })).code === "CART_CHANGED";
  }],
  ["five simultaneous place_order calls make one order", async () => {
    const call = await shopper();
    await call("add_to_cart", { dish_id: "D0001" });
    const { confirmation_id } = (await call("preview_order")).data;
    const answers = await Promise.all(Array.from({ length: 5 }, () => call("place_order", { confirmation_id })));
    return answers.filter((a) => a.ok).length === 1;
  }],
];

let passed = 0;
for (const [name, check] of checks) {
  const ok = await check().catch((error: unknown) => { console.error(error); return false; });
  if (ok) passed++;
  console.log(`${ok ? "pass" : "FAIL"}  ${name}`);
}
console.log(`\n${passed} of ${checks.length} guardrail checks passed against ${base}`);
process.exit(passed === checks.length ? 0 : 1);
