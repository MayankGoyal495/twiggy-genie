import { z } from "zod";
import { getDb } from "@/db/client";
import { profileInput } from "@/mcp/schemas";
import { createUser } from "@/server/auth";
import { body, publicUser, route, startSession } from "@/server/http";

const input = profileInput.extend({ name: z.string().trim().min(1).max(60), email: z.email().max(200), password: z.string().min(8, "Use at least 8 characters").max(200) });

export const POST = route(async (request) => {
  const db = await getDb();
  const user = await createUser(db, { ...(await body(request, input)), kind: "member" });
  await startSession(db, user);
  return publicUser(user);
});
