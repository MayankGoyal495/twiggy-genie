import { requireUser, route } from "@/server/http";
import { previewOrder } from "@/server/orders";

export const POST = route(async (request) => {
  const { db, user } = await requireUser(request);
  return previewOrder(db, user);
});
