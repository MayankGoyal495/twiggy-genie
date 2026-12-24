import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { groupView, joinGroup, joinInput } from "@/server/group";
import { body, route } from "@/server/http";

type Context = { params: Promise<{ code: string }> };
const cookieName = (code: string) => `twiggy_friend_${code}`;

export const GET = route(async (_request, { params }: Context) => {
  const { code } = await params;
  return groupView(await getDb(), code, (await cookies()).get(cookieName(code))?.value);
});

/** Joining needs no account, only the link. */
export const POST = route(async (request, { params }: Context) => {
  const { code } = await params;
  const db = await getDb();
  const token = await joinGroup(db, code, await body(request, joinInput));
  (await cookies()).set(cookieName(code), token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 3 * 3600 });
  return groupView(db, code, token);
});
