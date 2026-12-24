/**
 * Connects to a running server over HTTP with real MCP clients.
 * Skipped unless TWIGGY_URL is set: TWIGGY_URL=http://localhost:3000 npm test
 */
import { Client as CurrentClient, StreamableHTTPClientTransport as CurrentTransport } from "@modelcontextprotocol/client";
import { Client as LegacyClient } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport as LegacyTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { describe, expect, it } from "vitest";

const base = process.env.TWIGGY_URL?.replace(/\/$/, "");
const TOOLS = ["add_to_cart", "cancel_order", "get_menu", "place_order", "preview_order", "search_restaurants", "track_order", "view_cart"];

async function token(profile: object = { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 500 }) {
  const response = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(profile) });
  expect(response.status).toBe(200);
  return ((await response.json()) as { token: string }).token;
}

const connect = {
  "2025-era SDK": async (bearer: string) => {
    const client = new LegacyClient({ name: "e2e", version: "1" });
    await client.connect(new LegacyTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${bearer}` } } }));
    return client;
  },
  "current SDK": async (bearer: string) => {
    const client = new CurrentClient({ name: "e2e", version: "1" });
    await client.connect(new CurrentTransport(new URL(`${base}/mcp`), { requestInit: { headers: { authorization: `Bearer ${bearer}` } } }));
    return client;
  },
};

describe.skipIf(!base)("MCP over HTTP", () => {
  describe.each(Object.keys(connect) as (keyof typeof connect)[])("%s", (kind) => {
    it("lists the 8 tools with schemas and completes an order", async () => {
      const client = await connect[kind](await token());
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(TOOLS);
      for (const tool of tools) {
        expect(tool.inputSchema.type).toBe("object");
        expect(tool.outputSchema?.type).toBe("object");
      }

      const call = async (name: string, args: Record<string, unknown> = {}) => {
        const result = (await client.callTool({ name, arguments: args })) as { isError?: boolean; structuredContent?: any; content: { text: string }[] };
        return { failed: result.isError === true, data: result.structuredContent ?? JSON.parse(result.content[0]!.text) };
      };
      expect((await call("get_menu", { restaurant_id: "R001" })).data.dishes).toHaveLength(25);
      expect((await call("search_restaurants", { query: "dosa", max_price: 400 })).data.total_dishes).toBeGreaterThan(0);
      expect((await call("add_to_cart", { dish_id: "D0001" })).data.total).toBe(343);
      expect((await call("place_order", { confirmation_id: "guess" })).data.error.code).toBe("CONFIRMATION_INVALID");
      const { confirmation_id } = (await call("preview_order")).data;
      const placed = await call("place_order", { confirmation_id });
      expect(placed.data.status).toBe("PLACED");
      expect((await call("place_order", { confirmation_id })).failed).toBe(true);
      expect((await call("track_order")).data.order_id).toBe(placed.data.order.order_id);
      expect((await call("cancel_order", { order_id: placed.data.order.order_id })).data.status).toBe("CANCELLED");
      await client.close();
    });
  });

  it("rejects missing and wrong tokens", async () => {
    for (const headers of [{}, { authorization: "Bearer nope" }] as Record<string, string>[]) {
      const response = await fetch(`${base}/mcp`, {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      expect(response.status).toBe(401);
    }
  });

  it("accepts every diet in the contract and rejects nonsense", async () => {
    for (const diet of ["veg", "jain", "eggetarian", "nonveg"]) expect(await token({ diet, allergens: ["peanut"], city: "Delhi", budget: 500 })).toMatch(/^twg_/);
    const bad = await fetch(`${base}/api/eval/token`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ diet: "keto", city: "Delhi" }) });
    expect(bad.status).toBe(400);
  });
});
