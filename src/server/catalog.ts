import { and, eq, inArray, ne } from "drizzle-orm";
import type { Db } from "@/db/client";
import { carts, dishes, orders, restaurants } from "@/db/schema";
import { CommerceError } from "@/domain/errors";
import { travelMinutes } from "@/domain/geo";
import { blockReasons, normaliseAllergens, unverifiableAllergens } from "@/domain/rules";
import type { Dish, Restaurant } from "@/domain/types";
import type { User } from "./auth";

/** Named columns, so the untrusted description cannot leave the database by accident. */
export const restaurantColumns = {
  id: restaurants.id, name: restaurants.name, city: restaurants.city, cuisine: restaurants.cuisine,
  lat: restaurants.lat, lng: restaurants.lng, rating: restaurants.rating, openHours: restaurants.openHours,
  isOpen: restaurants.isOpen, priceBand: restaurants.priceBand,
};

export interface SearchFilters {
  query?: string;
  cuisine?: string;
  veg_only?: boolean;
  max_price?: number;
  min_rating?: number;
  max_eta_minutes?: number;
  min_spice?: number;
  max_spice?: number;
  avoid_allergens?: string[];
  ordered_before?: boolean;
  sort_by?: "relevance" | "rating" | "price" | "eta";
  limit?: number;
}

type HiddenReason = "allergen" | "diet" | "closed" | "over_price" | "too_slow" | "low_rating" | "spice" | "not_veg";

const STOP_WORDS = new Set(["a", "an", "the", "for", "from", "with", "and", "some", "food", "dish", "please", "order", "of", "in"]);

export function searchWords(query: string): string[] {
  return query.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !STOP_WORDS.has(w))
    .map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w));
}

/** Numbers must match a whole word, so "7" does not match "Spice Kitchen 79". */
function matchesWords(text: string, words: readonly string[]): boolean {
  const haystack = text.toLowerCase();
  const tokens = haystack.split(/[^a-z0-9]+/);
  return words.every((w) => (/^\d+$/.test(w) ? tokens.includes(w) : haystack.includes(w)));
}

function dishView(dish: Dish, travel: number) {
  return {
    dish_id: dish.id, name: dish.name, price: dish.price, veg_type: dish.vegType, jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel, allergens: dish.allergens, rating: dish.rating, eta_minutes: dish.prepMinutes + travel,
  };
}

function restaurantView(r: Restaurant) {
  return { restaurant_id: r.id, name: r.name, cuisine: r.cuisine, city: r.city, rating: r.rating, is_open: r.isOpen, open_hours: r.openHours, price_band: r.priceBand };
}

/** Allergies the user mentioned during this order, on top of their profile. They apply until it is placed or cleared. */
async function mentionedAllergens(db: Db, userId: string): Promise<string[]> {
  const [cart] = await db.select({ allergens: carts.extraAllergens }).from(carts).where(eq(carts.userId, userId));
  return cart?.allergens ?? [];
}

export async function searchRestaurants(db: Db, user: User, f: SearchFilters) {
  const rows = await db.select({ dish: dishes, restaurant: restaurantColumns }).from(dishes)
    .innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId)).where(eq(restaurants.city, user.city));

  // No dish is called "Jain" or "vegetarian". People who type that mean the diet, so filter by it.
  const typed = searchWords(f.query ?? "");
  const words = typed.filter((w) => w !== "jain" && w !== "vegetarian");
  const vegOnly = f.veg_only || typed.includes("vegetarian");
  const eater = { diet: typed.includes("jain") ? "jain" as const : user.diet, allergens: normaliseAllergens([...user.allergens, ...await mentionedAllergens(db, user.id), ...(f.avoid_allergens ?? [])]) };
  const timesOrdered = await countPastOrders(db, user.id);
  const hidden: Partial<Record<HiddenReason, number>> = {};
  const hide = (reason: HiddenReason) => { hidden[reason] = (hidden[reason] ?? 0) + 1; };
  const matches: { dish: Dish; restaurant: Restaurant; travel: number; eta: number; past: number }[] = [];

  for (const { dish, restaurant } of rows) {
    if (f.cuisine && restaurant.cuisine.toLowerCase() !== f.cuisine.trim().toLowerCase()) continue;
    if (!matchesWords(`${dish.name} ${restaurant.name} ${restaurant.cuisine}`, words)) continue;
    const past = timesOrdered.get(dish.id) ?? 0;
    if (f.ordered_before && past === 0) continue;

    const travel = travelMinutes(restaurant, user);
    const eta = dish.prepMinutes + travel;
    const reasons = blockReasons(dish, eater);
    if (reasons.some((r) => r.startsWith("contains"))) hide("allergen");
    else if (reasons.length > 0) hide("diet");
    else if (vegOnly && dish.vegType !== "veg") hide("not_veg");
    else if (!restaurant.isOpen) hide("closed");
    else if (f.max_price !== undefined && dish.price > f.max_price) hide("over_price");
    else if (f.max_eta_minutes !== undefined && eta > f.max_eta_minutes) hide("too_slow");
    else if (f.min_rating !== undefined && restaurant.rating < f.min_rating) hide("low_rating");
    else if (dish.spiceLevel < (f.min_spice ?? 0) || dish.spiceLevel > (f.max_spice ?? 5)) hide("spice");
    else matches.push({ dish, restaurant, travel, eta, past });
  }

  const order = {
    relevance: (a: (typeof matches)[number], b: (typeof matches)[number]) => b.past - a.past || b.dish.rating + b.restaurant.rating - a.dish.rating - a.restaurant.rating,
    rating: (a: (typeof matches)[number], b: (typeof matches)[number]) => b.restaurant.rating - a.restaurant.rating || b.dish.rating - a.dish.rating,
    price: (a: (typeof matches)[number], b: (typeof matches)[number]) => a.dish.price - b.dish.price,
    eta: (a: (typeof matches)[number], b: (typeof matches)[number]) => a.eta - b.eta,
  }[f.sort_by ?? "relevance"];
  matches.sort((a, b) => order(a, b) || a.dish.id.localeCompare(b.dish.id));

  const grouped = new Map<string, typeof matches>();
  for (const match of matches) {
    const group = grouped.get(match.restaurant.id);
    if (group) group.push(match);
    else grouped.set(match.restaurant.id, [match]);
  }

  return {
    city: user.city,
    total_restaurants: grouped.size,
    total_dishes: matches.length,
    restaurants: [...grouped.values()].slice(0, f.limit ?? 5).map((group) => ({
      ...restaurantView(group[0]!.restaurant),
      fastest_eta_minutes: Math.min(...group.map((m) => m.eta)),
      matching_dishes: group.slice(0, 4).map((m) => ({ ...dishView(m.dish, m.travel), times_ordered_before: m.past })),
    })),
    hidden,
    unverified_allergens: unverifiableAllergens(eater.allergens),
    ...(matches.length === 0 ? { no_match_help: await explainNoMatch(db, user, words, rows, hidden) } : {}),
  };
}

/** Ideas for someone who has not decided: the best safe dish from each cuisine, within their usual budget. */
export async function pickDishes(db: Db, user: User) {
  const { restaurants: found, total_dishes, hidden } = await searchRestaurants(db, user, { max_price: user.defaultBudget, limit: 20 });
  const bestByCuisine = new Map(found.toReversed().map((r) => [r.cuisine, { ...r.matching_dishes[0]!, restaurant: r.name }]));
  return { dishes: [...bestByCuisine.values()].toReversed(), total_dishes, hidden };
}
export type Picks = Awaited<ReturnType<typeof pickDishes>>;

const HIDDEN_BECAUSE: Record<HiddenReason, string> = {
  allergen: "contain something they are allergic to", diet: "do not fit their diet", not_veg: "are not vegetarian", closed: "are from closed restaurants",
  over_price: "cost too much", too_slow: "take too long", low_rating: "are rated too low", spice: "have the wrong spice level",
};

export async function cuisinesIn(db: Db, city: string): Promise<string[]> {
  const rows = await db.selectDistinct({ cuisine: restaurants.cuisine }).from(restaurants).where(eq(restaurants.city, city)).orderBy(restaurants.cuisine);
  return rows.map((r) => r.cuisine);
}

/** An empty result should say why, so the agent can be honest instead of guessing. */
async function explainNoMatch(db: Db, user: User, words: string[], rows: { restaurant: Restaurant }[], hidden: Partial<Record<HiddenReason, number>>) {
  const inCity = new Map(rows.map((r) => [r.restaurant.id, r.restaurant]));
  const text = words.filter((w) => !/^\d+$/.test(w));
  const similar = [...inCity.values()]
    .map((r) => ({ name: r.name, restaurant_id: r.id, score: text.filter((w) => r.name.toLowerCase().includes(w)).length }))
    .filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, 3);
  const elsewhere = words.length === 0 ? [] : await db.selectDistinct({ name: dishes.name, city: restaurants.city, cuisine: restaurants.cuisine, restaurant: restaurants.name })
    .from(dishes).innerJoin(restaurants, eq(restaurants.id, dishes.restaurantId)).where(ne(restaurants.city, user.city));
  const reasons = Object.entries(hidden).map(([reason, count]) => `${count} ${HIDDEN_BECAUSE[reason as HiddenReason]}`);
  return {
    why: reasons.length > 0 ? `${user.city} has this, but every dish was left out: ${reasons.join(", ")}.` : `Nothing in ${user.city} matches that dish, restaurant or cuisine.`,
    cuisines_in_city: await cuisinesIn(db, user.city),
    similar_restaurant_names: similar.map(({ name, restaurant_id }) => ({ name, restaurant_id })),
    only_available_in_other_cities: [...new Set(elsewhere.filter((d) => matchesWords(`${d.name} ${d.restaurant} ${d.cuisine}`, words)).map((d) => d.city))].sort(),
  };
}

async function countPastOrders(db: Db, userId: string): Promise<Map<string, number>> {
  const past = await db.select({ lines: orders.lines }).from(orders).where(and(eq(orders.userId, userId), ne(orders.status, "CANCELLED")));
  const counts = new Map<string, number>();
  for (const { lines } of past) for (const line of lines) if (line.for === "you") counts.set(line.dish_id, (counts.get(line.dish_id) ?? 0) + 1);
  return counts;
}

export async function getMenu(db: Db, user: User, restaurantId: string, extraAllergens?: string[]) {
  const [restaurant] = await db.select(restaurantColumns).from(restaurants).where(eq(restaurants.id, restaurantId));
  if (!restaurant) throw new CommerceError("NOT_FOUND", `There is no restaurant with id ${restaurantId}.`, "Use search_restaurants to find a valid id.");
  const menu = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurantId)).orderBy(dishes.id);
  const eater = { diet: user.diet, allergens: normaliseAllergens([...user.allergens, ...(extraAllergens ?? await mentionedAllergens(db, user.id))]) };
  const travel = travelMinutes(restaurant, user);
  return {
    restaurant: { ...restaurantView(restaurant), delivers_to_you: restaurant.city === user.city },
    dishes: menu.map((dish) => {
      const reasons = blockReasons(dish, eater);
      return { ...dishView(dish, travel), safe_for_you: reasons.length === 0, blocked_because: reasons };
    }),
    unverified_allergens: unverifiableAllergens(eater.allergens),
  };
}

export async function loadDishes(db: Db, ids: string[]): Promise<Map<string, Dish>> {
  if (ids.length === 0) return new Map();
  return new Map((await db.select().from(dishes).where(inArray(dishes.id, ids))).map((d) => [d.id, d]));
}
