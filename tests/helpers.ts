import { connectEmbedded } from "@/db/client";
import type { CommerceError } from "@/domain/errors";
import { createUser, type ProfileInput } from "@/server/auth";

export const testDb = () => connectEmbedded();

export const makeUser = (db: Awaited<ReturnType<typeof testDb>>["db"], profile: Partial<ProfileInput> = {}) =>
  createUser(db, { name: "Test", kind: "eval", diet: "nonveg", city: "Bengaluru", ...profile });

/** Resolves to the error code, or "OK" when nothing was refused. */
export const codeOf = (work: Promise<unknown>): Promise<string> =>
  work.then(() => "OK", (error: CommerceError) => error.code ?? `unexpected: ${error}`);
