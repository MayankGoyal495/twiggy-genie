import { createMCPClient } from "@ai-sdk/mcp";
import type { ToolSet } from "ai";
import type { Db } from "@/db/client";
import type { ToolName } from "@/mcp/server";
import { issueToken, revokeToken, type User } from "@/server/auth";

/** What Genie and the browser see: the tool's data, or the reason it refused. */
export type ToolOutput =
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; error: { code: string; message: string; next_step?: string } };

type McpResult = { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { type: string; text?: string }[] };

function unwrap(result: McpResult): ToolOutput {
  if (!result.isError && result.structuredContent) return { ok: true, data: result.structuredContent };
  const text = result.content?.find((c) => c.type === "text")?.text ?? "";
  try {
    return { ok: false, error: JSON.parse(text).error };
  } catch {
    return { ok: false, error: { code: "INVALID_INPUT", message: text || "The tool failed." } }; // schema errors arrive as plain text
  }
}

/**
 * Connects to the Twiggy MCP server as this user. Genie has no private route
 * into the shop: same endpoint, same token check, same schemas as Claude or
 * Cursor. The request is handed to the route in-process, which avoids a network
 * hop and never sends the token to a host name taken from a request header.
 */
export async function connectTools(db: Db, user: User) {
  const token = await issueToken(db, user.id, "mcp", 1 / 24);
  const { POST } = await import("@/app/mcp/route");
  const client = await createMCPClient({
    transport: {
      type: "http", url: "http://twiggy.internal/mcp", headers: { authorization: `Bearer ${token}` },
      fetch: (input, init) => POST(new Request(input, init)),
    },
    maxRetries: 0,
  });
  const definitions = await client.tools();

  const call = async (name: ToolName, args: object = {}): Promise<ToolOutput> =>
    unwrap((await definitions[name]!.execute!(args, { toolCallId: name, messages: [], context: {} } as never)) as McpResult);

  /** True while the latest successful cart action by the model was a preview. */
  let previewIsCurrent = false;
  const callFromModel = async (name: ToolName, args: object) => {
    const output = await call(name, args);
    if (output.ok && name === "preview_order") previewIsCurrent = true;
    if (output.ok && name === "add_to_cart") previewIsCurrent = false;
    return output;
  };

  /** Everything except place_order. The model is never able to place an order. */
  const forModel: ToolSet = Object.fromEntries(
    Object.entries(definitions).filter(([name]) => name !== "place_order")
      .map(([name, tool]) => [name, { ...tool, toModelOutput: undefined, execute: (args: object) => callFromModel(name as ToolName, args) }]),
  ) as ToolSet;

  return { call, forModel, previewIsCurrent: () => previewIsCurrent, close: async () => { await client.close(); await revokeToken(db, token); } };
}
