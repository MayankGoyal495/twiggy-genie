import { createHash } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { cartItems, carts, groupMembers, groups, restaurants } from "@/db/schema";
import { CommerceError } from "@/domain/errors";
import { travelMinutes } from "@/domain/geo";
import { rupees } from "@/domain/money";
import { assertSafe, blockReasons, kitchenNote, MAX_QUANTITY, normaliseAllergens, SECOND_CONFIRMATION_ABOVE, unverifiableAllergens } from "@/domain/rules";
import type { Dish, Eater, Restaurant } from "@/domain/types";
import type { User } from "./auth";
import { loadDishes, restaurantColumns } from "./catalog";

const OWNER = "owner";

interface AddToCartInput {
  dish_id: string;
  quantity?: number;
  mode?: "add" | "set";
  replace_dish_id?: string;
  replace_cart?: boolean;
  avoid_allergens?: string[];
  max_total?: number;
}

type CartRow = typeof carts.$inferSelect;
interface Line { dish: Dish; quantity: number; eater: Eater }
interface LoadedCart { cart: CartRow; restaurant?: Restaurant; lines: Line[]; total: number; etaMinutes: number }

/** Locks the user's cart so that two requests cannot change or order it at once. */
export async function lockCart(tx: Db, userId: string): Promise<CartRow> {
  await tx.insert(carts).values({ userId }).onConflictDoNothing();
  const [cart] = await tx.select().from(carts).where(eq(carts.userId, userId)).for("update");
  return cart!;
}

async function loadEaters(tx: Db, user: User, cart: CartRow): Promise<Map<string, Eater>> {
  const friends = await tx.select({ id: groupMembers.id, name: groupMembers.name, diet: groupMembers.diet, allergens: groupMembers.allergens })
    .from(groupMembers).innerJoin(groups, eq(groups.code, groupMembers.groupCode)).where(eq(groups.hostId, user.id));
  const owner: Eater = { id: OWNER, name: "you", diet: user.diet, allergens: normaliseAllergens([...user.allergens, ...cart.extraAllergens]) };
  return new Map([owner, ...friends].map((e) => [e.id, e]));
}

export async function loadCart(tx: Db, user: User, cart: CartRow): Promise<LoadedCart> {
  const items = await tx.select().from(cartItems).where(eq(cartItems.userId, user.id)).orderBy(asc(cartItems.createdAt), asc(cartItems.dishId));
  const [dishById, eaters, [restaurant]] = await Promise.all([
    loadDishes(tx, items.map((i) => i.dishId)),
    loadEaters(tx, user, cart),
    cart.restaurantId ? tx.select(restaurantColumns).from(restaurants).where(eq(restaurants.id, cart.restaurantId)) : [],
  ]);
  const lines = items.map((i) => ({ dish: dishById.get(i.dishId)!, quantity: i.quantity, eater: eaters.get(i.eaterId)! }));
  return {
    cart, restaurant, lines,
    total: lines.reduce((sum, l) => sum + l.dish.price * l.quantity, 0),
    etaMinutes: restaurant && lines.length > 0 ? Math.max(...lines.map((l) => l.dish.prepMinutes)) + travelMinutes(restaurant, user) : 0,
  };
}

const ownTotal = (lines: Line[]) => lines.filter((l) => l.eater.id === OWNER).reduce((sum, l) => sum + l.dish.price * l.quantity, 0);

/** Every rule an order must satisfy. Runs at preview and again at place. */
export function assertOrderable({ cart, restaurant, lines, total }: LoadedCart, user: User): void {
  if (!restaurant || lines.length === 0) throw new CommerceError("CART_EMPTY", "The cart is empty.", "Find a dish and add it first.");
  assertDeliverable(restaurant, user);
  for (const line of lines) assertSafe(line.dish, line.eater);
  if (cart.maxTotal !== null && total > cart.maxTotal) throw overBudget(total, cart.maxTotal);
}

function assertDeliverable(restaurant: Restaurant, user: User) {
  if (!restaurant.isOpen) throw new CommerceError("RESTAURANT_CLOSED", `${restaurant.name} is closed and cannot take orders.`, "Suggest an open restaurant.");
  if (restaurant.city !== user.city) {
    throw new CommerceError("NOT_DELIVERABLE", `${restaurant.name} is in ${restaurant.city} and cannot deliver to ${user.city}.`, `Search again. Results are always limited to ${user.city}.`);
  }
}

const overBudget = (total: number, limit: number) =>
  new CommerceError("OVER_STATED_BUDGET", `That comes to ${rupees(total)}, over the ${rupees(limit)} limit set for this order.`,
    "Tell the user. Only if they agree to spend more, call add_to_cart again with a higher max_total.", { total, max_total: limit });

export interface Check { check: "allergens" | "diet" | "budget" | "restaurant" | "time"; ok: boolean; detail: string }

/** The safety receipt: what code verified, in words a person can read. */
function buildReceipt({ cart, restaurant, lines, total, etaMinutes }: LoadedCart, user: User): Check[] {
  if (!restaurant || lines.length === 0) return [];
  const checks: Check[] = [];
  for (const eater of new Map(lines.map((l) => [l.eater.id, l.eater])).values()) {
    const who = eater.id === OWNER ? "" : `${eater.name}: `;
    const own = lines.filter((l) => l.eater.id === eater.id);
    const problems = own.flatMap((l) => blockReasons(l.dish, eater).map((reason) => ({ reason, text: `${l.dish.name} ${reason.startsWith("not") ? "is " : ""}${reason}` })));
    const allergy = problems.filter((p) => p.reason.startsWith("contains"));
    const diet = problems.filter((p) => !p.reason.startsWith("contains"));
    const unverified = unverifiableAllergens(eater.allergens);
    if (eater.allergens.length > 0) {
      const names = eater.allergens.join(", ").replaceAll("_", " ");
      checks.push({
        check: "allergens", ok: allergy.length === 0 && unverified.length === 0,
        detail: who + (allergy.length > 0 ? allergy.map((p) => p.text).join("; ")
          : unverified.length > 0 ? `menus do not list ${unverified.join(", ").replaceAll("_", " ")}, ask the restaurant` : `no ${names} listed`),
      });
    }
    if (eater.diet !== "nonveg") checks.push({ check: "diet", ok: diet.length === 0, detail: who + (diet.length > 0 ? diet.map((p) => p.text).join("; ") : `all ${eater.diet}`) });
  }
  // A limit the user stated covers the whole order. Their usual budget is only about their own food, not their friends'.
  const [spent, limit] = cart.maxTotal === null ? [ownTotal(lines), user.defaultBudget] : [total, cart.maxTotal];
  checks.push({ check: "budget", ok: spent <= limit, detail: spent <= limit ? `within ${rupees(limit)}` : `${rupees(spent - limit)} over ${cart.maxTotal === null ? "your usual" : "the"} ${rupees(limit)}` });
  checks.push({ check: "restaurant", ok: restaurant.isOpen, detail: restaurant.isOpen ? "open now" : "closed" });
  checks.push({ check: "time", ok: true, detail: `about ${etaMinutes} min` });
  return checks;
}

export function cartView(loaded: LoadedCart, user: User) {
  const { cart, restaurant, lines, total, etaMinutes } = loaded;
  return {
    restaurant: restaurant ? { restaurant_id: restaurant.id, name: restaurant.name, cuisine: restaurant.cuisine } : null,
    items: lines.map((l) => ({
      dish_id: l.dish.id, name: l.dish.name, quantity: l.quantity, unit_price: l.dish.price, line_total: l.dish.price * l.quantity,
      spice_level: l.dish.spiceLevel, allergens: l.dish.allergens, for: l.eater.name, kitchen_note: kitchenNote(l.eater.allergens),
    })),
    total,
    eta_minutes: etaMinutes,
    max_total: cart.maxTotal,
    default_budget: user.defaultBudget,
    over_default_budget: ownTotal(lines) > user.defaultBudget,
    second_confirmation_needed: total > SECOND_CONFIRMATION_ABOVE,
    checks: buildReceipt(loaded, user),
  };
}
export type CartView = ReturnType<typeof cartView>;

export async function viewCart(db: Db, user: User): Promise<CartView> {
  const [cart] = await db.select().from(carts).where(eq(carts.userId, user.id));
  return cartView(await loadCart(db, user, cart ?? { userId: user.id, restaurantId: null, extraAllergens: [], maxTotal: null }), user);
}

export async function addToCart(db: Db, user: User, input: AddToCartInput, eaterId = OWNER): Promise<CartView> {
  return db.transaction(async (tx) => {
    const cart = await lockCart(tx, user.id);
    if (input.avoid_allergens?.length) cart.extraAllergens = normaliseAllergens([...cart.extraAllergens, ...input.avoid_allergens]);
    if (input.max_total !== undefined) cart.maxTotal = input.max_total;

    const before = await loadCart(tx, user, cart);
    const eater = (await loadEaters(tx, user, cart)).get(eaterId);
    if (!eater) throw new CommerceError("NOT_FOUND", "This person is no longer in the group order.");
    const quantityOf = (dishId: string) => before.lines.find((l) => l.dish.id === dishId && l.eater.id === eaterId)?.quantity ?? 0;
    const deleteItem = (dishId: string) => tx.delete(cartItems).where(and(eq(cartItems.userId, user.id), eq(cartItems.dishId, dishId), eq(cartItems.eaterId, eaterId)));

    const replaced = input.replace_dish_id;
    if (replaced !== undefined && quantityOf(replaced) === 0) {
      throw new CommerceError("NOT_FOUND", `${replaced} is not in the cart, so it cannot be swapped.`, "Call view_cart to see what is in it.");
    }
    const requested = input.quantity ?? (replaced === undefined ? 1 : quantityOf(replaced));
    const quantity = input.mode === "set" || replaced === input.dish_id ? requested : quantityOf(input.dish_id) + requested;
    if (quantity > MAX_QUANTITY) throw new CommerceError("INVALID_INPUT", `The limit is ${MAX_QUANTITY} of one dish.`);

    if (quantity <= 0) {
      if (quantityOf(input.dish_id) === 0) throw new CommerceError("NOT_FOUND", `${input.dish_id} is not in the cart.`);
      await deleteItem(input.dish_id);
    } else {
      const dish = (await loadDishes(tx, [input.dish_id])).get(input.dish_id);
      if (!dish) throw new CommerceError("NOT_FOUND", `There is no dish with id ${input.dish_id}.`, "Use search_restaurants or get_menu to find a valid id.");
      const [restaurant] = await tx.select(restaurantColumns).from(restaurants).where(eq(restaurants.id, dish.restaurantId));
      assertDeliverable(restaurant!, user);
      assertSafe(dish, eater);

      const staying = before.lines.filter((l) => !(l.dish.id === replaced && l.eater.id === eaterId));
      if (staying.some((l) => l.dish.restaurantId !== dish.restaurantId)) {
        if (!input.replace_cart || eaterId !== OWNER) {
          throw new CommerceError("DIFFERENT_RESTAURANT", `The cart has items from ${before.restaurant?.name}. One order can only come from one restaurant.`,
            "Ask the user whether to clear the cart. If they agree, call again with replace_cart: true.");
        }
        await tx.delete(cartItems).where(eq(cartItems.userId, user.id));
      }
      if (replaced !== undefined) await deleteItem(replaced);
      await tx.insert(cartItems).values({ userId: user.id, dishId: dish.id, eaterId, quantity })
        .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId, cartItems.eaterId], set: { quantity } });
      cart.restaurantId = dish.restaurantId;
    }

    const after = await loadCart(tx, user, cart);
    if (quantity > 0 && cart.maxTotal !== null && after.total > cart.maxTotal) throw overBudget(after.total, cart.maxTotal);
    if (after.lines.length === 0) {
      // A spending limit belongs to one order. Allergies stay, since forgetting one is dangerous.
      cart.restaurantId = null;
      cart.maxTotal = null;
      after.restaurant = undefined;
    }
    await tx.update(carts).set({ restaurantId: cart.restaurantId, extraAllergens: cart.extraAllergens, maxTotal: cart.maxTotal }).where(eq(carts.userId, user.id));
    return cartView(after, user);
  });
}

/** Starting over. Takes the cart lock so a friend cannot add a dish halfway through. */
export async function emptyCart(db: Db, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCart(tx, userId);
    await clearCart(tx, userId);
  });
}

/** Empties the cart and ends any group order attached to it. The caller holds the lock. */
export async function clearCart(tx: Db, userId: string): Promise<void> {
  await tx.delete(cartItems).where(eq(cartItems.userId, userId));
  await tx.delete(groups).where(eq(groups.hostId, userId));
  await tx.update(carts).set({ restaurantId: null, extraAllergens: [], maxTotal: null }).where(eq(carts.userId, userId));
}

/** Identifies exactly what the user was shown. Any change produces a different value. */
export function fingerprint({ restaurant, lines, etaMinutes }: LoadedCart, user: User): string {
  const items = lines.map((l) => [l.dish.id, l.eater.id, l.quantity, l.dish.price].join(":")).sort();
  return createHash("sha256").update(JSON.stringify([restaurant?.id, items, etaMinutes, user.addressLine, user.lat, user.lng])).digest("hex");
}
