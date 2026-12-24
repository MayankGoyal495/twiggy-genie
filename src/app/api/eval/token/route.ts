import { getDb } from "@/db/client";
import { profileInput } from "@/mcp/schemas";
import { createUser, issueToken } from "@/server/auth";
import { body, route } from "@/server/http";

/** Required by the contest: a fresh user with this profile, and an MCP bearer token for it. */
export const POST = route(async (request) => {
  const profile = await body(request, profileInput);
  const db = await getDb();
  const user = await createUser(db, { ...profile, name: "Eval user", kind: "eval" });
  return { token: await issueToken(db, user.id, "mcp", 7) };
});
