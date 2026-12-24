import { profileInput } from "@/mcp/schemas";
import { updateProfile } from "@/server/auth";
import { body, publicUser, requireUser, route } from "@/server/http";

export const GET = route(async (request) => publicUser((await requireUser(request)).user));

export const PUT = route(async (request) => {
  const { db, user } = await requireUser(request);
  return publicUser(await updateProfile(db, user.id, await body(request, profileInput)));
});
