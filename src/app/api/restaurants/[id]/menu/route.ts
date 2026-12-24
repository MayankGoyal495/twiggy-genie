import { getMenu } from "@/server/catalog";
import { requireUser, route } from "@/server/http";

export const GET = route(async (request, { params }: { params: Promise<{ id: string }> }) => {
  const { db, user } = await requireUser(request);
  return getMenu(db, user, (await params).id);
});
