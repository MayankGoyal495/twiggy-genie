import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { and, eq, gt } from "drizzle-orm";
import type { Db } from "@/db/client";
import { credentials, users } from "@/db/schema";
import { CommerceError } from "@/domain/errors";
import { CITIES, parseCity } from "@/domain/geo";
import { normaliseAllergens, parseDiet } from "@/domain/rules";

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, length: number) => Promise<Buffer>;
const DAY_MS = 24 * 60 * 60 * 1000;

export const SESSION_COOKIE = "twiggy_session";
export const SESSION_DAYS = 30;

export type User = typeof users.$inferSelect;

export const newId = (prefix: string, bytes = 12) => `${prefix}_${randomBytes(bytes).toString("base64url")}`;
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `${salt.toString("base64")}.${(await scrypt(password, salt, 64)).toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [salt, hash] = stored.split(".");
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  return timingSafeEqual(await scrypt(password, Buffer.from(salt, "base64"), expected.length), expected);
}

export interface ProfileInput {
  diet: string;
  allergens?: string[];
  city: string;
  budget?: number;
  address?: string;
}

/** Turns loose input into a valid profile, or explains what is wrong with it. */
export function parseProfile(input: ProfileInput) {
  const diet = parseDiet(input.diet);
  if (!diet) throw new CommerceError("INVALID_INPUT", `Unknown diet "${input.diet}". Use veg, jain, eggetarian or nonveg.`);
  const city = parseCity(input.city);
  if (!city) throw new CommerceError("INVALID_INPUT", `Twiggy does not deliver in "${input.city}". Cities: ${Object.keys(CITIES).join(", ")}.`);
  return {
    diet,
    city,
    ...CITIES[city]!,
    allergens: normaliseAllergens(input.allergens ?? []),
    defaultBudget: Math.round(input.budget ?? 500),
    addressLine: input.address?.trim() || `City centre, ${city}`,
  };
}

export async function createUser(
  db: Db,
  input: ProfileInput & { name: string; kind: User["kind"]; email?: string; password?: string },
): Promise<User> {
  const [user] = await db.insert(users).values({
    id: newId("usr"),
    name: input.name.trim(),
    kind: input.kind,
    email: input.email?.trim().toLowerCase(),
    passwordHash: input.password ? await hashPassword(input.password) : null,
    ...parseProfile(input),
  }).onConflictDoNothing({ target: users.email }).returning();
  if (!user) throw new CommerceError("INVALID_INPUT", "An account with this email already exists. Log in instead.");
  return user;
}

const DUMMY_HASH = hashPassword(randomBytes(16).toString("hex"));

export async function login(db: Db, email: string, password: string): Promise<User> {
  const [user] = await db.select().from(users).where(eq(users.email, email.trim().toLowerCase()));
  // Always do the slow comparison, so timing does not reveal which emails exist.
  const matches = await verifyPassword(password, user?.passwordHash ?? (await DUMMY_HASH));
  if (!user || !matches) throw new CommerceError("UNAUTHORIZED", "Wrong email or password.");
  return user;
}

export async function updateProfile(db: Db, userId: string, input: ProfileInput): Promise<User> {
  const [user] = await db.update(users).set(parseProfile(input)).where(eq(users.id, userId)).returning();
  return user!;
}

export async function issueToken(db: Db, userId: string, kind: "session" | "mcp", days: number): Promise<string> {
  const token = `${kind === "mcp" ? "twg" : "ses"}_${randomBytes(32).toString("base64url")}`;
  await db.insert(credentials).values({ tokenHash: hashToken(token), userId, kind, expiresAt: new Date(Date.now() + days * DAY_MS) });
  return token;
}

export async function userFromToken(db: Db, token: string | undefined, kind: "session" | "mcp"): Promise<User | undefined> {
  if (!token) return undefined;
  const [row] = await db.select({ user: users }).from(credentials)
    .innerJoin(users, eq(users.id, credentials.userId))
    .where(and(eq(credentials.tokenHash, hashToken(token)), eq(credentials.kind, kind), gt(credentials.expiresAt, new Date())));
  return row?.user;
}

export async function revokeToken(db: Db, token: string): Promise<void> {
  await db.delete(credentials).where(eq(credentials.tokenHash, hashToken(token)));
}
