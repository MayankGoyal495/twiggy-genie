import { mkdirSync } from "node:fs";
import path from "node:path";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { seed } from "./seed";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema, ExtractTablesWithRelations<typeof schema>>;

const MIGRATIONS = path.join(process.cwd(), "drizzle");

/** Hosted Postgres (Neon). Migrating is a deploy step, not a request-time one. */
export async function connectPostgres(url: string, options: { migrate?: boolean } = {}) {
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const pool = new Pool({ connectionString: url, max: 5, idleTimeoutMillis: 10_000 });
  const db = drizzle(pool, { schema });
  if (options.migrate) {
    const { migrate } = await import("drizzle-orm/node-postgres/migrator");
    await migrate(db, { migrationsFolder: MIGRATIONS });
    await seed(db);
  }
  return { db: db as unknown as Db, close: () => pool.end() };
}

/** Postgres compiled to wasm. Gives tests and local development a real database with no setup. */
export async function connectEmbedded(directory?: string) {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  if (directory) mkdirSync(directory, { recursive: true });
  const client = await PGlite.create(directory);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  await seed(db as unknown as Db);
  return { db: db as unknown as Db, close: () => client.close() };
}

const globalStore = globalThis as unknown as { twiggyDb?: Promise<Db> };

export function getDb(): Promise<Db> {
  globalStore.twiggyDb ??= open().catch((error: unknown) => {
    globalStore.twiggyDb = undefined; // let the next request try again
    throw error;
  });
  return globalStore.twiggyDb;
}

async function open(): Promise<Db> {
  const url = process.env.DATABASE_URL;
  if (url) return (await connectPostgres(url)).db;
  if (process.env.VERCEL) throw new Error("DATABASE_URL is not set");
  return (await connectEmbedded(path.join(process.cwd(), ".data", "pg"))).db;
}
