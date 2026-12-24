import { requireUser, route } from "@/server/http";
import { closeGroup, hostGroup, openGroup } from "@/server/group";

export const GET = route(async (request) => {
  const { db, user } = await requireUser(request);
  return { group: await hostGroup(db, user) };
});

export const POST = route(async (request) => {
  const { db, user } = await requireUser(request);
  await openGroup(db, user);
  return { group: await hostGroup(db, user) };
});

export const DELETE = route(async (request) => {
  const { db, user } = await requireUser(request);
  await closeGroup(db, user);
  return { group: null };
});
