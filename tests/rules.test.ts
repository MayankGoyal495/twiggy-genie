import { describe, expect, it } from "vitest";
import dishes from "../data/dishes.json";
import { distanceKm, parseCity, travelMinutes } from "@/domain/geo";
import { stepsReached } from "@/domain/lifecycle";
import { blockReasons, normaliseAllergens, parseDiet, unverifiableAllergens } from "@/domain/rules";
import { TAGGED_ALLERGENS, type Dish } from "@/domain/types";

const dish = (over: Partial<Dish> = {}): Dish => ({
  id: "D1", restaurantId: "R1", name: "Test Dish", vegType: "veg", jainFriendly: false, spiceLevel: 1, allergens: [], price: 100, prepMinutes: 10, rating: 4, ...over,
});

describe("allergens", () => {
  it("understands the words people use", () => {
    expect(normaliseAllergens(["Peanuts"])).toEqual(["peanut"]);
    expect(normaliseAllergens(["nuts"])).toEqual(["peanut", "tree_nut"]);
    expect(normaliseAllergens(["Tree Nuts", "milk", "prawns"])).toEqual(["dairy", "shellfish", "tree_nut"]);
  });

  it("keeps allergens it does not know and reports them as unverifiable", () => {
    expect(normaliseAllergens(["Sesame"])).toEqual(["sesame"]);
    expect(normaliseAllergens(["peanut, milk and Eggs", "gluten free", "soy allergy"])).toEqual(["dairy", "egg", "gluten", "peanut", "soy"]);
    expect(unverifiableAllergens(["sesame", "peanut"])).toEqual(["sesame"]);
  });

  it("matches untagged allergens on the dish name", () => {
    expect(blockReasons(dish({ name: "Fish Fry", vegType: "nonveg" }), { diet: "nonveg", allergens: ["fish"] })).toEqual(["contains fish"]);
  });

  it("covers every allergen used in the dataset", () => {
    expect([...new Set(dishes.flatMap((d) => d.allergens))].sort()).toEqual([...TAGGED_ALLERGENS].sort());
  });
});

describe("diet", () => {
  it.each([
    ["veg", "egg", false], ["veg", "nonveg", false], ["veg", "veg", true],
    ["eggetarian", "egg", true], ["eggetarian", "nonveg", false], ["nonveg", "nonveg", true],
  ] as const)("%s and a %s dish: %s", (diet, vegType, allowed) => {
    expect(blockReasons(dish({ vegType }), { diet, allergens: [] }).length === 0).toBe(allowed);
  });

  it("jain needs a jain-friendly dish, not just a veg one", () => {
    expect(blockReasons(dish(), { diet: "jain", allergens: [] })).toEqual(["not jain"]);
    expect(blockReasons(dish({ jainFriendly: true }), { diet: "jain", allergens: [] })).toEqual([]);
  });

  it("parses spelling variants", () => {
    expect(["Non-Veg", "VEGETARIAN", "eggitarian", "Jain", "keto"].map(parseDiet)).toEqual(["nonveg", "veg", "eggetarian", "jain", undefined]);
  });
});

describe("geography", () => {
  it("measures distance and travel time", () => {
    const a = { lat: 12.968, lng: 77.587 };
    expect(distanceKm(a, a)).toBe(0);
    expect(distanceKm(a, { lat: 13.058, lng: 77.587 })).toBeCloseTo(10, 0);
    expect(travelMinutes(a, { lat: 13.058, lng: 77.587 })).toBe(32); // 10 km x 1.3 at 25 km/h
  });
  it("knows old city names", () => expect([parseCity("bangalore"), parseCity(" PUNE "), parseCity("Paris")]).toEqual(["Bengaluru", "Pune", undefined]));
});

describe("simulator", () => {
  const placed = new Date("2026-12-24T12:00:00Z");
  const at = (s: number) => stepsReached(placed, new Date(placed.getTime() + s * 1000)).at(-1)!.status;
  it("moves through every status in order", () => {
    expect([0, 19, 20, 45, 90, 149, 150, 9999].map(at)).toEqual(["PLACED", "PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "OUT_FOR_DELIVERY", "DELIVERED", "DELIVERED"]);
  });
});
