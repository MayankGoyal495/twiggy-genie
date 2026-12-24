import { searchInput } from "@/mcp/schemas";
import { searchRestaurants } from "@/server/catalog";
import { requireUser, route } from "@/server/http";

const NUMBERS = ["max_price", "min_rating", "max_eta_minutes", "min_spice", "max_spice", "limit"];
const BOOLEANS = ["veg_only", "ordered_before"];

/** GET /api/restaurants?query=biryani&max_price=300&veg_only=true */
export const GET = route(async (request) => {
  const { db, user } = await requireUser(request);
  const params = [...new URL(request.url).searchParams].map(([key, value]) => [
    key, NUMBERS.includes(key) ? Number(value) : BOOLEANS.includes(key) ? value === "true" : key === "avoid_allergens" ? value.split(",") : value,
  ]);
  return searchRestaurants(db, user, searchInput.parse(Object.fromEntries(params)));
});
