import { issueToken } from "@/server/auth";
import { requireUser, route } from "@/server/http";

/** A bearer token for connecting Claude, Cursor or any MCP client to this account. Shown once. */
export const POST = route(async (request) => {
  const { db, user } = await requireUser(request);
  return { token: await issueToken(db, user.id, "mcp", 60) };
});
