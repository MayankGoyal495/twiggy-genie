import { createMcpHandler, withMcpAuth } from "mcp-handler";
import { getDb } from "@/db/client";
import { INSTRUCTIONS, registerTools } from "@/mcp/server";
import { userFromToken } from "@/server/auth";

export const maxDuration = 60;

const handler = createMcpHandler(registerTools, { serverInfo: { name: "twiggy", version: "1.0.0" }, instructions: INSTRUCTIONS });

const authenticated = withMcpAuth(handler, async (_request, token) => {
  const user = await userFromToken(await getDb(), token, "mcp");
  return user && token ? { token, clientId: user.id, scopes: [], extra: { user } } : undefined;
}, { required: true });

export { authenticated as GET, authenticated as POST, authenticated as DELETE };
