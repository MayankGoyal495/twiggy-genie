import { cookies } from "next/headers";
import Link from "next/link";
import { FriendMenu } from "@/components/FriendMenu";
import { getDb } from "@/db/client";
import { CommerceError } from "@/domain/errors";
import { groupView } from "@/server/group";

export default async function GroupPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const token = (await cookies()).get(`twiggy_friend_${code}`)?.value;
  const view = await groupView(await getDb(), code, token).catch((error: unknown) => {
    if (error instanceof CommerceError) return error.message;
    throw error;
  });
  if (typeof view === "string") return <main className="friend"><h1>{view}</h1><p>Ask your friend for a new link, or <Link href="/">start your own order</Link>.</p></main>;
  return <FriendMenu code={code} initial={view} />;
}
