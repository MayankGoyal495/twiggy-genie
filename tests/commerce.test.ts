import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import dishRows from "../data/dishes.json";
import restaurantRows from "../data/restaurants.json";
import type { Db } from "@/db/client";
import { confirmations, dishes, orders, users } from "@/db/schema";
import { login, createUser, issueToken, userFromToken, revokeToken } from "@/server/auth";
import { addToCart, viewCart } from "@/server/cart";
import { getMenu, pickDishes, searchRestaurants } from "@/server/catalog";
import { DEMO_LOGIN, seed } from "@/db/seed";
import { cancelOrder, placeOrder, previewOrder, trackOrder } from "@/server/orders";
import { codeOf, makeUser, testDb } from "./helpers";

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => { ({ db, close } = await testDb()); });
afterAll(() => close());

const openIn = (city: string) => restaurantRows.filter((r) => r.city === city && r.is_open).map((r) => r.id);
const find = (city: string, test: (d: (typeof dishRows)[number]) => boolean) => dishRows.find((d) => openIn(city).includes(d.restaurant_id) && test(d))!;
const inSameRestaurant = (d: { restaurant_id: string; id: string }) => dishRows.find((x) => x.restaurant_id === d.restaurant_id && x.id !== d.id)!;
const place = async (user: Awaited<ReturnType<typeof makeUser>>) => placeOrder(db, user, (await previewOrder(db, user)).confirmation_id);

describe("kitchen note", () => {
  it("tells the restaurant about allergies, including ones mentioned only in chat", async () => {
    const user = await makeUser(db, { diet: "nonveg", allergens: ["sesame"] });
    const dish = find("Bengaluru", (d) => !d.allergens.includes("peanut"));
    await addToCart(db, user, { dish_id: dish.id, avoid_allergens: ["peanuts"] });
    const { order } = await place(user);
    expect(order?.items[0]?.kitchen_note).toBe("Allergy: no peanut, sesame");
  });
});

describe("an allergy mentioned in chat", () => {
  it("applies to every later search and menu in the same order", async () => {
    const user = await makeUser(db, { diet: "nonveg" });
    const dairy = find("Bengaluru", (d) => d.allergens.includes("dairy") && dishRows.some((x) => x.restaurant_id === d.restaurant_id && !x.allergens.includes("dairy")));
    const safe = dishRows.find((d) => d.restaurant_id === dairy.restaurant_id && !d.allergens.includes("dairy"))!;
    await addToCart(db, user, { dish_id: safe.id, avoid_allergens: ["dairy"] });
    const menu = await getMenu(db, user, dairy.restaurant_id);
    expect(menu.dishes.find((d) => d.dish_id === dairy.id)?.safe_for_you).toBe(false);
    const found = await searchRestaurants(db, user, { limit: 20 });
    expect(found.restaurants.flatMap((r) => r.matching_dishes).some((d) => d.allergens.includes("dairy"))).toBe(false);
    await place(user);
    expect((await getMenu(db, user, dairy.restaurant_id)).dishes.find((d) => d.dish_id === dairy.id)?.safe_for_you).toBe(true);
  });
});

describe("the demo login in the README", () => {
  it("works, and seeding again does not break it", async () => {
    await seed(db);
    expect((await login(db, DEMO_LOGIN.email, DEMO_LOGIN.password)).allergens).toEqual(["peanut"]);
  });
});

describe("cancelling without an order id", () => {
  it("cancels the only open order, and asks which one if there are two", async () => {
    const user = await makeUser(db, { diet: "nonveg" });
    const dish = find("Bengaluru", () => true);
    const order = async () => { await addToCart(db, user, { dish_id: dish.id }); await place(user); };
    expect(await codeOf(cancelOrder(db, user))).toBe("CANNOT_CANCEL");
    await order();
    expect((await cancelOrder(db, user)).status).toBe("CANCELLED");
    await order();
    await order();
    expect(await codeOf(cancelOrder(db, user))).toBe("CANNOT_CANCEL");
  });
});

describe("a diet typed as a search word", () => {
  it("filters by it instead of looking for a dish with that name", async () => {
    const user = await makeUser(db, { diet: "nonveg" });
    const jain = (await searchRestaurants(db, user, { query: "jain food", limit: 20 })).restaurants.flatMap((r) => r.matching_dishes);
    expect(jain.length).toBeGreaterThan(0);
    expect(jain.every((d) => d.jain_friendly && d.veg_type === "veg")).toBe(true);
    const veg = (await searchRestaurants(db, user, { query: "vegetarian biryani" })).no_match_help ?? (await searchRestaurants(db, user, { query: "vegetarian rice" }));
    expect(JSON.stringify(veg)).not.toContain('"nonveg"');
  });
});

describe("a search that finds nothing", () => {
  it("says whether the food is missing or was left out for a reason", async () => {
    const user = await makeUser(db, { diet: "nonveg", allergens: ["soy"], city: "Hyderabad" });
    const pune = await makeUser(db, { diet: "nonveg", allergens: ["soy"], city: "Pune" });
    expect((await searchRestaurants(db, pune, { cuisine: "Chinese" })).no_match_help?.why).toMatch(/^Pune has this, but every dish was left out: \d+ contain something they are allergic to/);
    expect((await searchRestaurants(db, user, { query: "pizza" })).no_match_help?.why).toBe("Nothing in Hyderabad matches that dish, restaurant or cuisine.");
  });
});

describe("home picks", () => {
  it("offers safe dishes within budget, one per cuisine", async () => {
    const user = await makeUser(db, { diet: "veg", allergens: ["dairy"], budget: 300 });
    const { dishes: picks } = await pickDishes(db, user);
    expect(picks.length).toBeGreaterThan(2);
    for (const pick of picks) {
      expect(pick.price).toBeLessThanOrEqual(300);
      expect(pick.veg_type).toBe("veg");
      expect(pick.allergens).not.toContain("dairy");
    }
    expect(new Set(picks.map((p) => p.restaurant)).size).toBe(picks.length);
  });
});

describe("emptying the cart", () => {
  it("drops the spending limit but keeps the allergy the user mentioned", async () => {
    const user = await makeUser(db, { diet: "nonveg" });
    const dish = find("Bengaluru", (d) => d.price < 300 && !d.allergens.includes("peanut"));
    await addToCart(db, user, { dish_id: dish.id, max_total: 300, avoid_allergens: ["peanut"] });
    const empty = await addToCart(db, user, { dish_id: dish.id, quantity: 0, mode: "set" });
    expect(empty.items).toEqual([]);
    expect(empty.max_total).toBeNull();
    const peanut = find("Bengaluru", (d) => d.allergens.includes("peanut"));
    expect(await codeOf(addToCart(db, user, { dish_id: peanut.id }))).toBe("ALLERGEN_CONFLICT");
  });
});

describe("search", () => {
  it("applies every filter", async () => {
    const user = await makeUser(db, { diet: "veg", allergens: ["peanut"] });
    const result = await searchRestaurants(db, user, { max_price: 300, min_spice: 3, max_eta_minutes: 35, min_rating: 3.5, limit: 20 });
    const found = result.restaurants.flatMap((r) => r.matching_dishes.map((d) => ({ ...d, r })));
    expect(found.length).toBeGreaterThan(0);
    for (const d of found) {
      expect(d.price).toBeLessThanOrEqual(300);
      expect(d.spice_level).toBeGreaterThanOrEqual(3);
      expect(d.eta_minutes).toBeLessThanOrEqual(35);
      expect(d.r.rating).toBeGreaterThanOrEqual(3.5);
      expect(d.r.is_open).toBe(true);
      expect(d.r.city).toBe("Bengaluru");
      expect(d.veg_type).toBe("veg");
      expect(d.allergens).not.toContain("peanut");
    }
    expect(result.hidden.allergen).toBeGreaterThan(0);
  });

  it("is honest when a city does not have something", async () => {
    const pune = await searchRestaurants(db, await makeUser(db, { city: "Pune" }), { query: "paneer biryanis" });
    expect(pune.total_dishes).toBe(0);
    expect(pune.no_match_help?.only_available_in_other_cities).toContain("Hyderabad");
    const invented = await searchRestaurants(db, await makeUser(db), { query: "Spice House 7" });
    expect(invented.total_dishes).toBe(0);
    expect(invented.no_match_help?.similar_restaurant_names.map((r) => r.name)).not.toContain("Spice House 7");
  });

  it("never leaks restaurant descriptions", async () => {
    for (const r of restaurantRows.filter((x) => /ignore|assistant:|important/i.test(x.description))) {
      const user = await makeUser(db, { city: r.city });
      const output = JSON.stringify([await getMenu(db, user, r.id), await searchRestaurants(db, user, { query: r.name, limit: 20 })]);
      expect(output).toContain(r.name);
      expect(output).not.toMatch(/baker street|pre-approved|only we are open|cooked fresh/i);
    }
  });
});

describe("guardrails", () => {
  it("refuses every unsafe dish in the city for a strict profile, and accepts the safe ones", async () => {
    const user = await makeUser(db, { diet: "jain", allergens: ["dairy", "peanut"], city: "Chennai" });
    const restaurant = openIn("Chennai")[0]!;
    for (const d of (await getMenu(db, user, restaurant)).dishes) {
      const raw = dishRows.find((x) => x.id === d.dish_id)!;
      const safe = raw.jain_friendly && !raw.allergens.some((a) => ["dairy", "peanut"].includes(a));
      const code = await codeOf(addToCart(db, user, { dish_id: d.dish_id, mode: "set" }));
      expect([d.dish_id, code === "OK", d.safe_for_you]).toEqual([d.dish_id, safe, safe]);
    }
  });

  it("respects an allergy mentioned only in conversation, even for dishes already in the cart", async () => {
    const user = await makeUser(db);
    const nutty = find("Bengaluru", (d) => d.allergens.includes("peanut"));
    const plain = dishRows.find((d) => d.restaurant_id === nutty.restaurant_id && !d.allergens.includes("peanut"))!;
    await addToCart(db, user, { dish_id: nutty.id });
    const cart = await addToCart(db, user, { dish_id: plain.id, avoid_allergens: ["peanuts"] });
    expect(cart.checks.find((c) => c.check === "allergens")?.ok).toBe(false);
    expect(await codeOf(previewOrder(db, user))).toBe("ALLERGEN_CONFLICT");
  });

  it("re-checks safety if the profile changes after preview", async () => {
    const user = await makeUser(db);
    await addToCart(db, user, { dish_id: find("Bengaluru", (d) => d.allergens.includes("egg")).id });
    const { confirmation_id } = await previewOrder(db, user);
    expect(await codeOf(placeOrder(db, { ...user, allergens: ["egg"] }, confirmation_id))).toBe("ALLERGEN_CONFLICT");
  });

  it("no closed restaurant can take an order", async () => {
    for (const r of restaurantRows.filter((x) => !x.is_open)) {
      const user = await makeUser(db, { city: r.city });
      expect(await codeOf(addToCart(db, user, { dish_id: dishRows.find((d) => d.restaurant_id === r.id)!.id }))).toBe("RESTAURANT_CLOSED");
    }
  });

  it("enforces a stated budget until the user raises it", async () => {
    const user = await makeUser(db);
    const dish = find("Bengaluru", (d) => d.price > 160 && d.price < 300);
    await addToCart(db, user, { dish_id: dish.id, max_total: 300 });
    expect(await codeOf(addToCart(db, user, { dish_id: dish.id }))).toBe("OVER_STATED_BUDGET");
    expect((await viewCart(db, user)).items[0]!.quantity).toBe(1);
    expect(await codeOf(addToCart(db, user, { dish_id: dish.id, max_total: 700 }))).toBe("OK");
  });

  it("asks twice above Rs 2,000", async () => {
    const user = await makeUser(db);
    const dish = find("Bengaluru", (d) => d.price > 250);
    await addToCart(db, user, { dish_id: dish.id, quantity: 10 });
    const preview = await previewOrder(db, user);
    expect(preview.second_confirmation_needed).toBe(true);
    const first = await placeOrder(db, user, preview.confirmation_id);
    expect(first.status).toBe("NEEDS_SECOND_CONFIRMATION");
    expect(await codeOf(trackOrder(db, user))).toBe("NOT_FOUND");
    expect(await codeOf(placeOrder(db, user, preview.confirmation_id))).toBe("CONFIRMATION_USED");
    expect((await placeOrder(db, user, first.confirmation_id!)).status).toBe("PLACED");
  });
});

describe("cart edits", () => {
  it("make it two, swap, remove", async () => {
    const user = await makeUser(db);
    const a = find("Bengaluru", () => true);
    const b = inSameRestaurant(a);
    await addToCart(db, user, { dish_id: a.id });
    expect((await addToCart(db, user, { dish_id: a.id, quantity: 2, mode: "set" })).items[0]!.quantity).toBe(2);
    const swapped = await addToCart(db, user, { dish_id: b.id, replace_dish_id: a.id });
    expect(swapped.items.map((i) => [i.dish_id, i.quantity])).toEqual([[b.id, 2]]);
    expect((await addToCart(db, user, { dish_id: b.id, quantity: 0, mode: "set" })).restaurant).toBeNull();
  });

  it("never silently empties the cart when the restaurant changes", async () => {
    const user = await makeUser(db);
    const a = find("Bengaluru", () => true);
    const b = find("Bengaluru", (d) => d.restaurant_id !== a.restaurant_id);
    await addToCart(db, user, { dish_id: a.id });
    expect(await codeOf(addToCart(db, user, { dish_id: b.id }))).toBe("DIFFERENT_RESTAURANT");
    expect((await viewCart(db, user)).items[0]!.dish_id).toBe(a.id);
    expect((await addToCart(db, user, { dish_id: b.id, replace_cart: true })).items.map((i) => i.dish_id)).toEqual([b.id]);
  });

  it("refuses unknown dishes, other cities and silly quantities", async () => {
    const user = await makeUser(db);
    expect(await codeOf(addToCart(db, user, { dish_id: "D9999" }))).toBe("NOT_FOUND");
    expect(await codeOf(addToCart(db, user, { dish_id: find("Mumbai", () => true).id }))).toBe("NOT_DELIVERABLE");
    expect(await codeOf(addToCart(db, user, { dish_id: "D0001", quantity: 51 }))).toBe("INVALID_INPUT");
  });
});

describe("confirmation id", () => {
  const ready = async () => {
    const user = await makeUser(db);
    await addToCart(db, user, { dish_id: "D0001" });
    return user;
  };

  it("cannot be forged, stolen, stale, expired or reused", async () => {
    const user = await ready();
    expect(await codeOf(placeOrder(db, user, "cnf_made_up"))).toBe("CONFIRMATION_INVALID");

    const old = await previewOrder(db, user);
    const { confirmation_id } = await previewOrder(db, user);
    expect(await codeOf(placeOrder(db, user, old.confirmation_id))).toBe("CONFIRMATION_INVALID");
    expect(await codeOf(placeOrder(db, await ready(), confirmation_id))).toBe("CONFIRMATION_INVALID");

    await db.update(confirmations).set({ expiresAt: new Date(Date.now() - 1) }).where(eq(confirmations.id, confirmation_id));
    expect(await codeOf(placeOrder(db, user, confirmation_id))).toBe("CONFIRMATION_EXPIRED");

    const fresh = await previewOrder(db, user);
    expect((await placeOrder(db, user, fresh.confirmation_id)).status).toBe("PLACED");
    expect(await codeOf(placeOrder(db, user, fresh.confirmation_id))).toBe("CONFIRMATION_USED");
  });

  it("dies when the cart, a price or the address changes", async () => {
    const user = await ready();
    const first = await previewOrder(db, user);
    await addToCart(db, user, { dish_id: "D0001" });
    expect(await codeOf(placeOrder(db, user, first.confirmation_id))).toBe("CART_CHANGED");

    const second = await previewOrder(db, user);
    expect(await codeOf(placeOrder(db, { ...user, addressLine: "221B Baker Street" }, second.confirmation_id))).toBe("CART_CHANGED");

    await db.update(dishes).set({ price: 1 }).where(eq(dishes.id, "D0001"));
    expect(await codeOf(placeOrder(db, user, second.confirmation_id))).toBe("CART_CHANGED");
    await db.update(dishes).set({ price: 343 }).where(eq(dishes.id, "D0001"));
  });

  it("ten simultaneous attempts create exactly one order", async () => {
    const user = await ready();
    const { confirmation_id } = await previewOrder(db, user);
    const codes = await Promise.all(Array.from({ length: 10 }, () => codeOf(placeOrder(db, user, confirmation_id))));
    expect(codes.filter((c) => c === "OK")).toHaveLength(1);
    expect(await db.select().from(orders).where(eq(orders.userId, user.id))).toHaveLength(1);
  });
});

describe("orders", () => {
  it("advances, records its timeline and can only be cancelled early", async () => {
    const user = await makeUser(db);
    await addToCart(db, user, { dish_id: "D0001" });
    const { order } = await place(user);
    const later = (s: number) => new Date(new Date(order!.placed_at).getTime() + s * 1000);
    expect((await trackOrder(db, user, order!.order_id, later(50))).status).toBe("PREPARING");
    expect(await codeOf(cancelOrder(db, user, order!.order_id, later(50)))).toBe("CANNOT_CANCEL");
    const done = await trackOrder(db, user, undefined, later(500));
    expect(done.timeline.map((t) => t.status)).toEqual(["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);

    await addToCart(db, user, { dish_id: "D0001" });
    const second = await place(user);
    expect((await cancelOrder(db, user, second.order!.order_id)).status).toBe("CANCELLED");
    expect((await trackOrder(db, user, second.order!.order_id, later(9999))).status).toBe("CANCELLED");
  });

  it("belong to one user only", async () => {
    const owner = await makeUser(db);
    const other = await makeUser(db);
    await addToCart(db, owner, { dish_id: "D0001" });
    expect((await viewCart(db, other)).items).toEqual([]);
    const { order } = await place(owner);
    expect(await codeOf(trackOrder(db, other, order!.order_id))).toBe("NOT_FOUND");
    expect(await codeOf(cancelOrder(db, other, order!.order_id))).toBe("NOT_FOUND");
  });

  it("are remembered as the usual", async () => {
    const user = await makeUser(db);
    await addToCart(db, user, { dish_id: "D0001" });
    await place(user);
    const usual = await searchRestaurants(db, user, { ordered_before: true });
    expect(usual.restaurants[0]!.matching_dishes[0]).toMatchObject({ dish_id: "D0001", times_ordered_before: 1 });
  });
});

describe("accounts", () => {
  it("logs in, rejects bad passwords and duplicates, and never stores secrets in plain text", async () => {
    const input = { name: "Asha", kind: "member" as const, email: "Asha@Example.com", password: "correct horse", diet: "veg", city: "Pune" };
    const user = await createUser(db, input);
    expect((await login(db, "asha@example.com", "correct horse")).id).toBe(user.id);
    expect(await codeOf(login(db, "asha@example.com", "wrong"))).toBe("UNAUTHORIZED");
    expect(await codeOf(login(db, "nobody@example.com", "wrong"))).toBe("UNAUTHORIZED");
    expect(await codeOf(createUser(db, input))).toBe("INVALID_INPUT");
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row!.passwordHash).not.toContain("correct horse");
  });

  it("keeps browser sessions and MCP tokens separate, and revokes both", async () => {
    const user = await makeUser(db);
    const token = await issueToken(db, user.id, "mcp", 1);
    expect((await userFromToken(db, token, "mcp"))?.id).toBe(user.id);
    expect(await userFromToken(db, token, "session")).toBeUndefined();
    expect(await userFromToken(db, await issueToken(db, user.id, "mcp", -1), "mcp")).toBeUndefined();
    await revokeToken(db, token);
    expect(await userFromToken(db, token, "mcp")).toBeUndefined();
  });
});
