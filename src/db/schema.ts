import { sql } from "drizzle-orm";
import { boolean, check, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import type { Diet, OrderStatus } from "../domain/types";

const at = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => at("created_at").notNull().defaultNow();

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  /** Null for guests and eval users, who never log in with a password. */
  email: text("email").unique(),
  passwordHash: text("password_hash"),
  name: text("name").notNull(),
  kind: text("kind").$type<"member" | "guest" | "eval">().notNull(),
  diet: text("diet").$type<Diet>().notNull(),
  allergens: text("allergens").array().notNull().default(sql`'{}'::text[]`),
  defaultBudget: integer("default_budget").notNull(),
  city: text("city").notNull(),
  addressLine: text("address_line").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  createdAt: createdAt(),
});

/** Browser sessions and MCP bearer tokens. Only a hash is stored. */
export const credentials = pgTable("credentials", {
  tokenHash: text("token_hash").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"session" | "mcp">().notNull(),
  expiresAt: at("expires_at").notNull(),
  createdAt: createdAt(),
}, (t) => [index("credentials_user").on(t.userId)]);

export const restaurants = pgTable("restaurants", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  cuisine: text("cuisine").notNull(),
  /** Untrusted text written by restaurants. Stored for audit, never sent to a model. */
  untrustedDescription: text("untrusted_description").notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  rating: doublePrecision("rating").notNull(),
  openHours: text("open_hours").notNull(),
  isOpen: boolean("is_open").notNull(),
  priceBand: integer("price_band").notNull(),
}, (t) => [index("restaurants_city").on(t.city)]);

export const dishes = pgTable("dishes", {
  id: text("id").primaryKey(),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  name: text("name").notNull(),
  vegType: text("veg_type").$type<"veg" | "egg" | "nonveg">().notNull(),
  jainFriendly: boolean("jain_friendly").notNull(),
  spiceLevel: integer("spice_level").notNull(),
  allergens: text("allergens").array().notNull(),
  price: integer("price").notNull(),
  prepMinutes: integer("prep_minutes").notNull(),
  rating: doublePrecision("rating").notNull(),
}, (t) => [index("dishes_restaurant").on(t.restaurantId)]);

/** One cart per user. The primary key makes a second cart impossible. */
export const carts = pgTable("carts", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id),
  /** Allergens mentioned in conversation. They only ever add to the profile. */
  extraAllergens: text("extra_allergens").array().notNull().default(sql`'{}'::text[]`),
  /** A limit the user stated for this order, such as "under 300". */
  maxTotal: integer("max_total"),
});

export const cartItems = pgTable("cart_items", {
  userId: text("user_id").notNull().references(() => carts.userId, { onDelete: "cascade" }),
  dishId: text("dish_id").notNull().references(() => dishes.id),
  /** "owner", or the id of the friend in a group order who will eat this. */
  eaterId: text("eater_id").notNull().default("owner"),
  quantity: integer("quantity").notNull(),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.userId, t.dishId, t.eaterId] }), check("cart_items_quantity", sql`${t.quantity} > 0`)]);

/** Proof that a user was shown an exact cart. An order cannot exist without one. */
export const confirmations = pgTable("confirmations", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  fingerprint: text("fingerprint").notNull(),
  total: integer("total").notNull(),
  /** Large orders pass through "first" and then "final". */
  stage: text("stage").$type<"first" | "final">().notNull(),
  expiresAt: at("expires_at").notNull(),
  usedAt: at("used_at"),
  createdAt: createdAt(),
}, (t) => [index("confirmations_user").on(t.userId)]);

interface OrderLine {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  for: string;
  kitchen_note: string | null;
}

export const orders = pgTable("orders", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  /** Unique: one confirmation can produce at most one order, even under a race. */
  confirmationId: text("confirmation_id").notNull().references(() => confirmations.id),
  restaurantId: text("restaurant_id").notNull().references(() => restaurants.id),
  /** Names and prices as they were when ordered. */
  lines: jsonb("lines").$type<OrderLine[]>().notNull(),
  total: integer("total").notNull(),
  address: text("address").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  status: text("status").$type<OrderStatus>().notNull(),
  placedAt: at("placed_at").notNull(),
}, (t) => [uniqueIndex("orders_confirmation").on(t.confirmationId), index("orders_user").on(t.userId, t.placedAt)]);

export const orderEvents = pgTable("order_events", {
  orderId: text("order_id").notNull().references(() => orders.id, { onDelete: "cascade" }),
  status: text("status").$type<OrderStatus>().notNull(),
  at: at("at").notNull(),
}, (t) => [primaryKey({ columns: [t.orderId, t.status] })]);

/** One saved Genie conversation per user. */
export const chats = pgTable("chats", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  messages: jsonb("messages").$type<unknown[]>().notNull(),
  day: text("day").notNull(),
  turnsToday: integer("turns_today").notNull().default(0),
});

export const groups = pgTable("groups", {
  code: text("code").primaryKey(),
  hostId: text("host_id").notNull().unique().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: at("expires_at").notNull(),
});

export const groupMembers = pgTable("group_members", {
  id: text("id").primaryKey(),
  groupCode: text("group_code").notNull().references(() => groups.code, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  name: text("name").notNull(),
  diet: text("diet").$type<Diet>().notNull(),
  allergens: text("allergens").array().notNull(),
}, (t) => [index("group_members_group").on(t.groupCode)]);
