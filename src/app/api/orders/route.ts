import { placeInput } from "@/mcp/schemas";
import { body, requireUser, route } from "@/server/http";
import { listOrders, placeOrder } from "@/server/orders";

export const GET = route(async (request) => {
  const { db, user } = await requireUser(request);
  return { orders: await listOrders(db, user) };
});

export const POST = route(async (request) => {
  const { db, user } = await requireUser(request);
  return placeOrder(db, user, (await body(request, placeInput)).confirmation_id);
});
