import { addToCartInput } from "@/mcp/schemas";
import { addToCart, emptyCart, viewCart } from "@/server/cart";
import { body, requireUser, route } from "@/server/http";

export const GET = route(async (request) => {
  const { db, user } = await requireUser(request);
  return viewCart(db, user);
});

export const POST = route(async (request) => {
  const { db, user } = await requireUser(request);
  return addToCart(db, user, await body(request, addToCartInput));
});

export const DELETE = route(async (request) => {
  const { db, user } = await requireUser(request);
  await emptyCart(db, user.id);
  return viewCart(db, user);
});
