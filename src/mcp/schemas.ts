import { z } from "zod";
import { CUISINES, DIETS, ORDER_STATUSES } from "@/domain/types";

/** Tool inputs and outputs. The REST API validates with the same schemas. */

const dishId = z.string().regex(/^D\d{4}$/, "Dish ids look like D0001").describe("Dish id, for example D0001");
const restaurantId = z.string().regex(/^R\d{3}$/, "Restaurant ids look like R001").describe("Restaurant id, for example R001");
const allergens = z.array(z.string().max(40)).max(20);

export const searchInput = z.object({
  query: z.string().max(120).optional().describe("Words from a dish or restaurant name, such as 'paneer biryani'. Leave out for taste words like 'spicy'; use the filters."),
  cuisine: z.string().max(40).optional().describe(`One of: ${CUISINES.join(", ")}`),
  veg_only: z.boolean().optional(),
  max_price: z.number().positive().optional().describe("Highest price of a single dish, in rupees"),
  min_rating: z.number().min(0).max(5).optional().describe("Lowest restaurant rating"),
  max_eta_minutes: z.number().positive().optional().describe("Longest delivery time: preparation plus travel"),
  min_spice: z.number().int().min(0).max(5).optional().describe("0 is mild and 5 is very hot. 'Spicy' means 3 or more."),
  max_spice: z.number().int().min(0).max(5).optional(),
  avoid_allergens: allergens.optional().describe("Allergens the user mentioned that may not be in their profile. Profile allergens always apply."),
  ordered_before: z.boolean().optional().describe("Only dishes this user has ordered before, for requests like 'my usual'"),
  sort_by: z.enum(["relevance", "rating", "price", "eta"]).optional(),
  limit: z.number().int().min(1).max(20).optional().describe("How many restaurants to return. Default 5."),
});

export const menuInput = z.object({ restaurant_id: restaurantId });

export const addToCartInput = z.object({
  dish_id: dishId,
  quantity: z.number().int().min(0).max(50).optional().describe("Default 1. When swapping, defaults to the old dish's quantity."),
  mode: z.enum(["add", "set"]).optional().describe("'add' (default) adds to the current quantity. 'set' makes it exactly this many: 'make it two' is quantity 2 with 'set'. Setting 0 removes the dish."),
  replace_dish_id: dishId.optional().describe("Swap: remove this dish and add dish_id in one step"),
  replace_cart: z.boolean().optional().describe("Clear a cart from another restaurant first. Only after the user agrees."),
  avoid_allergens: allergens.optional().describe("Allergens the user mentioned in conversation. Enforced for the rest of this order."),
  max_total: z.number().int().positive().optional().describe("The spending limit the user stated for the whole order, in rupees. Enforced for the rest of this order."),
});

export const emptyInput = z.object({});
export const placeInput = z.object({ confirmation_id: z.string().min(1).max(100).describe("The id returned by preview_order for exactly this cart") });
export const trackInput = z.object({ order_id: z.string().max(60).optional().describe("Leave out for the latest order") });
export const cancelInput = z.object({ order_id: z.string().max(60).optional().describe("Leave out if the user has one order in progress") });

const kitchenNote = z.string().nullable().describe("Allergy note sent to the restaurant with this dish");

const dish = z.object({
  dish_id: z.string(), name: z.string(), price: z.number(), veg_type: z.enum(["veg", "egg", "nonveg"]), jain_friendly: z.boolean(),
  spice_level: z.number(), allergens: z.array(z.string()), rating: z.number(), eta_minutes: z.number(),
});
const restaurant = z.object({
  restaurant_id: z.string(), name: z.string(), cuisine: z.string(), city: z.string(), rating: z.number(),
  is_open: z.boolean(), open_hours: z.string(), price_band: z.number(),
});

export const searchOutput = z.object({
  city: z.string(),
  total_restaurants: z.number(),
  total_dishes: z.number(),
  restaurants: z.array(restaurant.extend({ fastest_eta_minutes: z.number(), matching_dishes: z.array(dish.extend({ times_ordered_before: z.number() })) })),
  hidden: z.record(z.string(), z.number()).describe("How many otherwise matching dishes were left out, and why"),
  unverified_allergens: z.array(z.string()).describe("Allergens that menus do not list, so safety cannot be promised"),
  no_match_help: z.object({
    why: z.string().describe("The reason nothing matched. Tell the user this, not that the food does not exist"),
    cuisines_in_city: z.array(z.string()),
    similar_restaurant_names: z.array(z.object({ name: z.string(), restaurant_id: z.string() })),
    only_available_in_other_cities: z.array(z.string()),
  }).optional(),
});

export const menuOutput = z.object({
  restaurant: restaurant.extend({ delivers_to_you: z.boolean() }),
  dishes: z.array(dish.extend({ safe_for_you: z.boolean(), blocked_because: z.array(z.string()) })),
  unverified_allergens: z.array(z.string()),
});

export const cartOutput = z.object({
  restaurant: z.object({ restaurant_id: z.string(), name: z.string(), cuisine: z.string() }).nullable(),
  items: z.array(z.object({
    dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number(), line_total: z.number(),
    spice_level: z.number(), allergens: z.array(z.string()), for: z.string().describe("Who will eat it: 'you' or a friend in a group order"),
    kitchen_note: kitchenNote,
  })),
  total: z.number(),
  eta_minutes: z.number(),
  max_total: z.number().nullable(),
  default_budget: z.number(),
  over_default_budget: z.boolean(),
  second_confirmation_needed: z.boolean(),
  checks: z.array(z.object({ check: z.enum(["allergens", "diet", "budget", "restaurant", "time"]), ok: z.boolean(), detail: z.string() })),
});

export const previewOutput = cartOutput.extend({
  confirmation_id: z.string(), expires_at: z.string(), delivery_address: z.string(), next_step: z.string(),
});

export const orderOutput = z.object({
  order_id: z.string(), status: z.enum(ORDER_STATUSES), restaurant: z.string(),
  items: z.array(z.object({ dish_id: z.string(), name: z.string(), quantity: z.number(), unit_price: z.number(), for: z.string(), kitchen_note: kitchenNote })),
  total: z.number(), delivery_address: z.string(), eta_minutes: z.number(), placed_at: z.string(), can_cancel: z.boolean(),
  timeline: z.array(z.object({ status: z.enum(ORDER_STATUSES), at: z.string() })),
});

export const placeOutput = z.object({
  status: z.enum(["PLACED", "NEEDS_SECOND_CONFIRMATION"]),
  message: z.string(),
  order: orderOutput.nullable(),
  total: z.number(),
  confirmation_id: z.string().nullable().describe("Only for large orders: the new id to use after the user agrees a second time"),
});

export const profileInput = z.object({
  diet: z.string().default("nonveg").describe(`One of: ${DIETS.join(", ")}`),
  allergens: allergens.default([]),
  city: z.string().default("Bengaluru"),
  budget: z.number().positive().max(100_000).optional(),
  address: z.string().max(200).optional(),
});
