import type { UIMessage } from "ai";
import { eq } from "drizzle-orm";
import { Genie } from "@/components/Genie";
import { Welcome } from "@/components/Welcome";
import { getDb } from "@/db/client";
import { chats } from "@/db/schema";
import { viewCart } from "@/server/cart";
import { pickDishes } from "@/server/catalog";
import { hostGroup } from "@/server/group";
import { currentUser, publicUser } from "@/server/http";
import { listOrders, trackOrder } from "@/server/orders";

/** Every visitor sees their own page, so the build must not render it or touch the database. */
export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await currentUser();
  if (!user) return <Welcome />;
  const db = await getDb();
  const [cart, [chat], pastOrders, group, picks] = await Promise.all([
    viewCart(db, user),
    db.select().from(chats).where(eq(chats.userId, user.id)),
    listOrders(db, user, 3),
    hostGroup(db, user),
    pickDishes(db, user),
  ]);
  const latest = pastOrders[0];
  const active = latest && latest.status !== "DELIVERED" && latest.status !== "CANCELLED" ? await trackOrder(db, user, latest.order_id) : null;
  return <Genie user={publicUser(user)} initialCart={cart} initialMessages={(chat?.messages ?? []) as UIMessage[]} initialOrder={active} initialGroup={group} picks={picks} pastOrders={pastOrders} />;
}
