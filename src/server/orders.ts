import { and, desc, eq, isNull } from "drizzle-orm";
import type { Db } from "@/db/client";
import { confirmations, orderEvents, orders, restaurants } from "@/db/schema";
import { CommerceError } from "@/domain/errors";
import { CANCELLABLE, stepsReached } from "@/domain/lifecycle";
import { rupees } from "@/domain/money";
import { kitchenNote, SECOND_CONFIRMATION_ABOVE } from "@/domain/rules";
import { newId, type User } from "./auth";
import { assertOrderable, cartView, clearCart, fingerprint, loadCart, lockCart } from "./cart";

const CONFIRMATION_MINUTES = 10;
const confirmationExpiry = () => new Date(Date.now() + CONFIRMATION_MINUTES * 60_000);

/** Checks everything and issues the only thing that can turn this exact cart into an order. */
export async function previewOrder(db: Db, user: User) {
  return db.transaction(async (tx) => {
    const loaded = await loadCart(tx, user, await lockCart(tx, user.id));
    assertOrderable(loaded, user);

    // Only the newest preview is valid.
    await tx.delete(confirmations).where(and(eq(confirmations.userId, user.id), isNull(confirmations.usedAt)));
    const id = newId("cnf", 18);
    const expiresAt = confirmationExpiry();
    const large = loaded.total > SECOND_CONFIRMATION_ABOVE;
    await tx.insert(confirmations).values({ id, userId: user.id, fingerprint: fingerprint(loaded, user), total: loaded.total, stage: large ? "first" : "final", expiresAt });

    return {
      confirmation_id: id,
      expires_at: expiresAt.toISOString(),
      ...cartView(loaded, user),
      delivery_address: user.addressLine,
      next_step: `Show this order to the user and wait for a clear yes before calling place_order.${large ? ` It is above ${rupees(SECOND_CONFIRMATION_ABOVE)}, so they will be asked twice.` : ""}`,
    };
  });
}

export async function placeOrder(db: Db, user: User, confirmationId: string) {
  return db.transaction(async (tx) => {
    const cart = await lockCart(tx, user.id);
    // Looking up by user as well as id means a stolen id is simply not found.
    const [confirmation] = await tx.select().from(confirmations)
      .where(and(eq(confirmations.id, confirmationId), eq(confirmations.userId, user.id))).for("update");

    if (!confirmation) throw new CommerceError("CONFIRMATION_INVALID", "This confirmation id is not valid.", "Call preview_order and show the result to the user.");
    if (confirmation.usedAt) {
      const [existing] = await tx.select({ id: orders.id }).from(orders).where(eq(orders.confirmationId, confirmationId));
      throw new CommerceError("CONFIRMATION_USED",
        existing ? `This confirmation already placed order ${existing.id}. Nothing was ordered twice.` : "This confirmation was already used.",
        existing ? "Call track_order for that order." : "Use the newer confirmation id, or call preview_order again.", { order_id: existing?.id });
    }
    if (confirmation.expiresAt <= new Date()) throw new CommerceError("CONFIRMATION_EXPIRED", "This confirmation has expired.", "Call preview_order again and ask the user.");

    const loaded = await loadCart(tx, user, cart);
    assertOrderable(loaded, user);
    if (fingerprint(loaded, user) !== confirmation.fingerprint) {
      throw new CommerceError("CART_CHANGED", "The order changed after the user saw it.", "Call preview_order again and show the new version.");
    }

    await tx.update(confirmations).set({ usedAt: new Date() }).where(eq(confirmations.id, confirmation.id));

    if (confirmation.stage === "first") {
      const id = newId("cnf", 18);
      const expiresAt = confirmationExpiry();
      await tx.insert(confirmations).values({ id, userId: user.id, fingerprint: confirmation.fingerprint, total: confirmation.total, stage: "final", expiresAt });
      return {
        status: "NEEDS_SECOND_CONFIRMATION" as const, order: null, total: loaded.total, confirmation_id: id,
        message: `Nothing has been ordered yet. This is ${rupees(loaded.total)}, above ${rupees(SECOND_CONFIRMATION_ABOVE)}. Ask the user once more, and only after a new yes call place_order with this new confirmation id.`,
      };
    }

    const [order] = await tx.insert(orders).values({
      id: newId("ord"), userId: user.id, confirmationId: confirmation.id, restaurantId: loaded.restaurant!.id,
      lines: loaded.lines.map((l) => ({ dish_id: l.dish.id, name: l.dish.name, quantity: l.quantity, unit_price: l.dish.price, for: l.eater.name, kitchen_note: kitchenNote(l.eater.allergens) })),
      total: loaded.total, address: user.addressLine, etaMinutes: loaded.etaMinutes, status: "PLACED", placedAt: new Date(),
    }).returning();
    await tx.insert(orderEvents).values({ orderId: order!.id, status: "PLACED", at: order!.placedAt });
    await clearCart(tx, user.id);
    return { status: "PLACED" as const, order: await orderView(tx, order!), total: loaded.total, confirmation_id: null, message: `Order ${order!.id} is placed.` };
  });
}

type OrderRow = typeof orders.$inferSelect;

async function orderView(tx: Db, order: OrderRow) {
  const [restaurant] = await tx.select({ name: restaurants.name }).from(restaurants).where(eq(restaurants.id, order.restaurantId));
  const timeline = await tx.select({ status: orderEvents.status, at: orderEvents.at }).from(orderEvents).where(eq(orderEvents.orderId, order.id)).orderBy(orderEvents.at);
  return {
    order_id: order.id, status: order.status, restaurant: restaurant!.name, items: order.lines, total: order.total,
    delivery_address: order.address, eta_minutes: order.etaMinutes, placed_at: order.placedAt.toISOString(),
    can_cancel: CANCELLABLE.includes(order.status), timeline: timeline.map((e) => ({ status: e.status, at: e.at.toISOString() })),
  };
}
type OrderView = Awaited<ReturnType<typeof orderView>>;

/** Loads the user's order under a lock and moves it to where the simulator says it is now. */
async function loadCurrentOrder(tx: Db, user: User, orderId: string | undefined, now: Date): Promise<OrderRow> {
  const [order] = await tx.select().from(orders)
    .where(and(eq(orders.userId, user.id), orderId ? eq(orders.id, orderId) : undefined)).orderBy(desc(orders.placedAt)).limit(1).for("update");
  if (!order) throw new CommerceError("NOT_FOUND", orderId ? `You have no order ${orderId}.` : "You have not ordered anything yet.");
  if (order.status === "CANCELLED" || order.status === "DELIVERED") return order;

  const steps = stepsReached(order.placedAt, now);
  const status = steps.at(-1)!.status;
  if (status !== order.status) {
    await tx.insert(orderEvents).values(steps.map((s) => ({ orderId: order.id, ...s }))).onConflictDoNothing();
    await tx.update(orders).set({ status }).where(eq(orders.id, order.id));
  }
  return { ...order, status };
}

export async function trackOrder(db: Db, user: User, orderId?: string, now = new Date()): Promise<OrderView> {
  return db.transaction(async (tx) => orderView(tx, await loadCurrentOrder(tx, user, orderId, now)));
}

async function onlyCancellableOrder(tx: Db, user: User): Promise<string> {
  const open = (await listOrders(tx, user)).filter((o) => CANCELLABLE.includes(o.status));
  if (open.length === 1) return open[0]!.order_id;
  if (open.length === 0) throw new CommerceError("CANNOT_CANCEL", "There is no order that can still be cancelled.", "Orders can be cancelled until the kitchen starts preparing them.");
  throw new CommerceError("CANNOT_CANCEL", `Which order? ${open.map((o) => `${o.restaurant} (${o.order_id})`).join(" or ")} can still be cancelled.`, "Ask the user which one, then pass its order_id.");
}

/** Without an id, cancels the order only if there is exactly one it could mean. */
export async function cancelOrder(db: Db, user: User, orderId?: string, now = new Date()): Promise<OrderView> {
  return db.transaction(async (tx) => {
    const order = await loadCurrentOrder(tx, user, orderId ?? await onlyCancellableOrder(tx, user), now);
    if (!CANCELLABLE.includes(order.status)) {
      throw new CommerceError("CANNOT_CANCEL", `This order is already ${order.status.toLowerCase().replaceAll("_", " ")}, so it cannot be cancelled.`, "Orders can be cancelled until the kitchen starts preparing them.");
    }
    await tx.update(orders).set({ status: "CANCELLED" }).where(eq(orders.id, order.id));
    await tx.insert(orderEvents).values({ orderId: order.id, status: "CANCELLED", at: now });
    return orderView(tx, { ...order, status: "CANCELLED" });
  });
}

export async function listOrders(db: Db, user: User, limit = 10) {
  const rows = await db.select({ order_id: orders.id, status: orders.status, restaurant: restaurants.name, total: orders.total, items: orders.lines, placed_at: orders.placedAt })
    .from(orders).innerJoin(restaurants, eq(restaurants.id, orders.restaurantId))
    .where(eq(orders.userId, user.id)).orderBy(desc(orders.placedAt)).limit(limit);
  const now = new Date();
  return rows.map((o) => ({ ...o, status: o.status === "CANCELLED" ? o.status : stepsReached(o.placed_at, now).at(-1)!.status }));
}
export type PastOrder = Awaited<ReturnType<typeof listOrders>>[number];
