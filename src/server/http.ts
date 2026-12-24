import { cookies } from "next/headers";
import { z } from "zod";
import { getDb, type Db } from "@/db/client";
import { CommerceError } from "@/domain/errors";
import { issueToken, SESSION_COOKIE, SESSION_DAYS, userFromToken, type User } from "./auth";

/** Wraps a route so that refusals and bad input become clean JSON errors. */
export function route<C>(work: (request: Request, context: C) => Promise<unknown>) {
  return async (request: Request, context: C): Promise<Response> => {
    try {
      const result = await work(request, context);
      return result instanceof Response ? result : Response.json(result);
    } catch (error) {
      if (error instanceof CommerceError) return Response.json(error.toJSON(), { status: error.httpStatus });
      if (error instanceof z.ZodError) return Response.json({ error: { code: "INVALID_INPUT", message: z.prettifyError(error) } }, { status: 400 });
      if (error instanceof SyntaxError) return Response.json({ error: { code: "INVALID_INPUT", message: "The body must be valid JSON." } }, { status: 400 });
      console.error("Request failed", error);
      return Response.json({ error: { code: "INTERNAL", message: "Something went wrong on our side." } }, { status: 500 });
    }
  };
}

/** Reads a JSON body. Requiring the JSON content type also blocks cross-site form posts. */
export async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  if (!request.headers.get("content-type")?.includes("application/json")) throw new CommerceError("INVALID_INPUT", "Send JSON with content-type application/json.");
  return schema.parse(await request.json());
}

export async function currentUser(): Promise<User | undefined> {
  return userFromToken(await getDb(), (await cookies()).get(SESSION_COOKIE)?.value, "session");
}

/** The API accepts the browser session or the same bearer token as the MCP server. */
export async function requireUser(request: Request): Promise<{ db: Db; user: User }> {
  const db = await getDb();
  const bearer = /^Bearer (.+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const user = bearer ? await userFromToken(db, bearer, "mcp") : await currentUser();
  if (!user) throw new CommerceError("UNAUTHORIZED", "Log in first.");
  return { db, user };
}

export async function startSession(db: Db, user: User): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, await issueToken(db, user.id, "session", SESSION_DAYS), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
}

export function publicUser(user: User) {
  return {
    name: user.name, email: user.email, is_guest: user.kind === "guest", diet: user.diet, allergens: user.allergens,
    budget: user.defaultBudget, city: user.city, address: user.addressLine,
  };
}
export type PublicUser = ReturnType<typeof publicUser>;
