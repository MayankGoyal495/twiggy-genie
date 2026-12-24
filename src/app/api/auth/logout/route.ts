import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { revokeToken, SESSION_COOKIE } from "@/server/auth";
import { route } from "@/server/http";

export const POST = route(async () => {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await revokeToken(await getDb(), token);
  jar.delete(SESSION_COOKIE);
  return { ok: true };
});
