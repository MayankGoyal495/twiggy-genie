import { requireUser, route } from "@/server/http";
import { cancelOrder } from "@/server/orders";

export const POST = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { db, user } = await requireUser(request);
  return cancelOrder(db, user, (await params).id);
});
