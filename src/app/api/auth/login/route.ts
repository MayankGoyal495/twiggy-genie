import { z } from "zod";
import { getDb } from "@/db/client";
import { login } from "@/server/auth";
import { body, publicUser, route, startSession } from "@/server/http";

export const POST = route(async (request) => {
  const { email, password } = await body(request, z.object({ email: z.string().max(200), password: z.string().max(200) }));
  const db = await getDb();
  const user = await login(db, email, password);
  await startSession(db, user);
  return publicUser(user);
});
