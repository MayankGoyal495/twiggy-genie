import { randomBytes } from "node:crypto";
import { and, count, eq, gt } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db/client";
import { carts, cartItems, groupMembers, groups, users } from "@/db/schema";
import { CommerceError } from "@/domain/errors";
import { normaliseAllergens, parseDiet } from "@/domain/rules";
import { hashToken, newId, type User } from "./auth";
import { addToCart, lockCart, viewCart } from "./cart";
import { getMenu } from "./catalog";

const HOURS_OPEN = 3;
const MAX_FRIENDS = 15;

export const joinInput = z.object({
  /** Shown to the host's assistant, so it may only look like a name. */
  name: z.string().trim().regex(/^[\p{L}\p{M}][\p{L}\p{M} .'-]{0,19}$/u, "Use a short name with letters only"),
  diet: z.string(),
  /** The host's assistant reads these too. */
  allergens: z.array(z.string().trim().regex(/^[\p{L}\p{M} _-]{2,20}$/u, "Use one short word per allergy, such as sesame")).max(12).default([]),
});

export const friendItemInput = z.object({ dish_id: z.string().max(10), quantity: z.number().int().min(0).max(10) });

/** Opens the host's cart to friends. The cart must already have a restaurant. */
export async function openGroup(db: Db, host: User): Promise<string> {
  const [cart] = await db.select().from(carts).where(eq(carts.userId, host.id));
  if (!cart?.restaurantId) throw new CommerceError("CART_EMPTY", "Add one dish first, so friends know which restaurant you chose.");
  const code = randomBytes(6).toString("base64url");
  const expiresAt = new Date(Date.now() + HOURS_OPEN * 3_600_000);
  const [group] = await db.insert(groups).values({ code, hostId: host.id, expiresAt })
    .onConflictDoUpdate({ target: groups.hostId, set: { expiresAt } }).returning(); // reopening keeps the same link
  return group!.code;
}

export async function hostGroup(db: Db, host: User) {
  const [group] = await db.select().from(groups).where(eq(groups.hostId, host.id));
  if (!group) return null;
  const members = await db.select({ name: groupMembers.name }).from(groupMembers).where(eq(groupMembers.groupCode, group.code));
  return { code: group.code, friends: members.map((m) => m.name) };
}

/** Closes the link and removes friends' dishes. The host's own dishes stay. */
export async function closeGroup(db: Db, host: User): Promise<void> {
  await db.transaction(async (tx) => {
    await lockCart(tx, host.id);
    const members = await tx.select({ id: groupMembers.id }).from(groupMembers).innerJoin(groups, eq(groups.code, groupMembers.groupCode)).where(eq(groups.hostId, host.id));
    for (const { id } of members) await tx.delete(cartItems).where(and(eq(cartItems.userId, host.id), eq(cartItems.eaterId, id)));
    await tx.delete(groups).where(eq(groups.hostId, host.id));
  });
}

async function findGroup(db: Db, code: string) {
  const [row] = await db.select({ host: users }).from(groups).innerJoin(users, eq(users.id, groups.hostId))
    .where(and(eq(groups.code, code), gt(groups.expiresAt, new Date())));
  if (!row) throw new CommerceError("NOT_FOUND", "This group order has been sent or closed.");
  return row.host;
}

export async function joinGroup(db: Db, code: string, input: z.infer<typeof joinInput>): Promise<string> {
  await findGroup(db, code);
  const diet = parseDiet(input.diet);
  if (!diet) throw new CommerceError("INVALID_INPUT", "Choose a diet.");
  const [members] = await db.select({ n: count() }).from(groupMembers).where(eq(groupMembers.groupCode, code));
  if ((members?.n ?? 0) >= MAX_FRIENDS) throw new CommerceError("INVALID_INPUT", `This group is full (${MAX_FRIENDS} friends).`);
  const token = randomBytes(24).toString("base64url");
  await db.insert(groupMembers).values({ id: newId("frd"), groupCode: code, tokenHash: hashToken(token), name: input.name, diet, allergens: normaliseAllergens(input.allergens) });
  return token;
}

async function findMember(db: Db, code: string, token: string | undefined) {
  if (!token) return undefined;
  const [member] = await db.select().from(groupMembers).where(and(eq(groupMembers.groupCode, code), eq(groupMembers.tokenHash, hashToken(token))));
  return member;
}

/** What a friend sees. The menu is checked against their own diet and allergies, not the host's. */
export async function groupView(db: Db, code: string, token: string | undefined) {
  const host = await findGroup(db, code);
  const member = await findMember(db, code, token);
  const cart = await viewCart(db, host);
  if (!cart.restaurant) throw new CommerceError("NOT_FOUND", "The host has not chosen a restaurant yet.");
  const hostName = host.kind === "guest" ? "Your friend" : host.name;
  const base = { host: hostName, restaurant: cart.restaurant.name };
  if (!member) return { ...base, me: null, dishes: [], items: [] };
  const menu = await getMenu(db, { ...host, diet: member.diet, allergens: member.allergens }, cart.restaurant.restaurant_id, []); // the host's allergies are not theirs
  const mine = await db.select({ dishId: cartItems.dishId, quantity: cartItems.quantity }).from(cartItems).where(and(eq(cartItems.userId, host.id), eq(cartItems.eaterId, member.id)));
  const quantities = new Map(mine.map((i) => [i.dishId, i.quantity]));
  return {
    ...base,
    me: { name: member.name, diet: member.diet, allergens: member.allergens },
    dishes: menu.dishes.map((d) => ({ ...d, my_quantity: quantities.get(d.dish_id) ?? 0 })),
    // Friends see who ordered what, but never each other's allergies.
    items: cart.items.map((i) => ({ name: i.name, quantity: i.quantity, for: i.for === "you" ? hostName : i.for })),
  };
}
export type GroupView = Awaited<ReturnType<typeof groupView>>;

export async function setFriendItem(db: Db, code: string, token: string | undefined, input: z.infer<typeof friendItemInput>): Promise<GroupView> {
  const host = await findGroup(db, code);
  const member = await findMember(db, code, token);
  if (!member) throw new CommerceError("UNAUTHORIZED", "Join the group first.");
  await addToCart(db, host, { ...input, mode: "set" }, member.id);
  return groupView(db, code, token);
}
