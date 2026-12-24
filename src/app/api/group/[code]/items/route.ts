import { cookies } from "next/headers";
import { getDb } from "@/db/client";
import { friendItemInput, setFriendItem } from "@/server/group";
import { body, route } from "@/server/http";

export const POST = route(async (request, { params }: { params: Promise<{ code: string }> }) => {
  const { code } = await params;
  return setFriendItem(await getDb(), code, (await cookies()).get(`twiggy_friend_${code}`)?.value, await body(request, friendItemInput));
});
