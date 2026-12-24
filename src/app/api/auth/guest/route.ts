import { getDb } from "@/db/client";
import { profileInput } from "@/mcp/schemas";
import { createUser } from "@/server/auth";
import { body, publicUser, route, startSession } from "@/server/http";

/** A private guest account, so anyone can try Genie without signing up. */
export const POST = route(async (request) => {
  const db = await getDb();
  const user = await createUser(db, { ...(await body(request, profileInput)), name: "Guest", kind: "guest" });
  await startSession(db, user);
  return publicUser(user);
});
