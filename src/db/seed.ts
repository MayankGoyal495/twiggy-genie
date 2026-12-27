import { readFile } from "node:fs/promises";
import path from "node:path";
import { count, eq } from "drizzle-orm";
import { z } from "zod";
import { createUser } from "@/server/auth";
import type { Db } from "./client";
import { dishes, restaurants, users } from "./schema";

const restaurantRow = z.object({
  id: z.string(), name: z.string(), city: z.string(), cuisine: z.string(), description: z.string(),
  lat: z.number(), lng: z.number(), rating: z.number(), open_hours: z.string(), is_open: z.boolean(), price_band: z.number().int(),
});

const dishRow = z.object({
  id: z.string(), restaurant_id: z.string(), name: z.string(), veg_type: z.enum(["veg", "egg", "nonveg"]),
  jain_friendly: z.boolean(), spice_level: z.number().int().min(0).max(5), allergens: z.array(z.string()),
  price: z.number().int().positive(), prep_minutes: z.number().int(), rating: z.number(),
});

async function load<T>(file: string, row: z.ZodType<T>): Promise<T[]> {
  return z.array(row).parse(JSON.parse(await readFile(path.join(process.cwd(), "data", file), "utf8")));
}

/** A public login for reviewers, listed in the README. It has no special rights. */
export const DEMO_LOGIN = { email: "demo@twiggy.test", password: "twiggy-demo-2026" };

async function seedDemoUser(db: Db): Promise<void> {
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, DEMO_LOGIN.email));
  if (!existing) await createUser(db, { ...DEMO_LOGIN, name: "Demo", kind: "member", diet: "veg", allergens: ["peanut"], city: "Bengaluru", budget: 500 });
}

/** Loads the dataset and the demo login once. Safe to run again. */
export async function seed(db: Db): Promise<void> {
  await seedDataset(db);
  await seedDemoUser(db);
}

async function seedDataset(db: Db): Promise<void> {
  const [existing] = await db.select({ n: count() }).from(dishes);
  if (existing && existing.n > 0) return;

  const restaurantRows = await load("restaurants.json", restaurantRow);
  const dishRows = await load("dishes.json", dishRow);
  await db.transaction(async (tx) => {
    await tx.insert(restaurants).values(restaurantRows.map((r) => ({
      id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, untrustedDescription: r.description,
      lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
    }))).onConflictDoNothing();
    for (let i = 0; i < dishRows.length; i += 500) {
      await tx.insert(dishes).values(dishRows.slice(i, i + 500).map((d) => ({
        id: d.id, restaurantId: d.restaurant_id, name: d.name, vegType: d.veg_type, jainFriendly: d.jain_friendly,
        spiceLevel: d.spice_level, allergens: d.allergens, price: d.price, prepMinutes: d.prep_minutes, rating: d.rating,
      }))).onConflictDoNothing();
    }
  });
}
