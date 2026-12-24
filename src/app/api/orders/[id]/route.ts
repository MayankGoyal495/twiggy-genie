import { requireUser, route } from "@/server/http";
import { trackOrder } from "@/server/orders";

export const GET = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { db, user } = await requireUser(request);
  return trackOrder(db, user, (await params).id);
});
