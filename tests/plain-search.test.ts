import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { plainFilters } from "@/agent/plain-search";
import type { Db } from "@/db/client";
import { testDb } from "./helpers";

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => { ({ db, close } = await testDb()); });
afterAll(() => close());

describe("searching without a model", () => {
  it.each([
    ["Something spicy under ₹300, within 40 minutes", { min_spice: 3, max_price: 300, max_eta_minutes: 40 }],
    ["paneer biryani please", { query: "paneer", cuisine: "Biryani" }],
    ["A dessert under 200", { cuisine: "Desserts", max_price: 200 }],
    ["not too spicy chinese", { cuisine: "Chinese", max_spice: 1 }],
    ["veg thali below Rs. 250", { query: "thali", veg_only: true, max_price: 250 }],
  ])("understands %j", async (text, expected) => {
    expect(await plainFilters(db, text)).toMatchObject(expected);
  });

  it.each(["I'm allergic to peanuts, any chicken?", "chicken without peanut", "chicken, no nuts please"])("never drops an allergy: %j", async (text) => {
    const filters = await plainFilters(db, text);
    expect(filters?.avoid_allergens).toContain("peanut");
    expect(filters?.query).toBe("chicken");
  });

  it("avoids what comes after 'without', not the dish itself", async () => {
    expect(await plainFilters(db, "paneer without soy")).toEqual({ query: "paneer", avoid_allergens: ["soy"] });
    expect(await plainFilters(db, "prawn curry, not too spicy")).toEqual({ query: "prawn curry", max_spice: 1 });
  });

  it.each([
    ["egg and peanut allergy, want biryani", ["egg", "peanut"]],
    ["allergic to nuts, prawns and egg", ["egg", "peanut", "shellfish", "tree_nut"]],
    ["I don't want eggs", ["egg"]],
    ["gluten free dessert", ["gluten"]],
  ])("catches every allergen in %j", async (text, expected) => expect((await plainFilters(db, text))?.avoid_allergens).toEqual(expected));

  it.each(["make it two", "hello", "surprise me", "yes"])("does not guess at %j", async (text) => expect(await plainFilters(db, text)).toBeUndefined());
});
