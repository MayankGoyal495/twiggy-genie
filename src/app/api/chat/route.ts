import { createUIMessageStreamResponse, generateId, type UIMessage } from "ai";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { runTurn } from "@/agent/genie";
import { getGenieModel } from "@/agent/model";
import { chats } from "@/db/schema";
import { CommerceError } from "@/domain/errors";
import { clearCart } from "@/server/cart";
import { body, requireUser, route } from "@/server/http";

export const maxDuration = 120;

/** Keeps one person from using up the shared model quota. */
const TURNS_PER_DAY = 80;
const SAVED_MESSAGES = 40;

const input = z.object({ text: z.string().trim().min(1).max(500), action: z.literal("preview").optional() });

export const GET = route(async (request) => {
  const { db, user } = await requireUser(request);
  const [chat] = await db.select().from(chats).where(eq(chats.userId, user.id));
  return { messages: chat?.messages ?? [] };
});

/** The browser sends only the new text. History comes from the database, so it cannot be forged. */
export const POST = route(async (request) => {
  const { db, user } = await requireUser(request);
  const { text, action } = await body(request, input);
  const [chat] = await db.select().from(chats).where(eq(chats.userId, user.id));

  const day = new Date().toISOString().slice(0, 10);
  const turnsToday = (chat?.day === day ? chat.turnsToday : 0) + 1;
  if (turnsToday > TURNS_PER_DAY) throw new CommerceError("RATE_LIMITED", "You have reached today's chat limit. The ticket still works, and chat is back tomorrow.");

  const save = (messages: UIMessage[]) => {
    const values = { messages: messages.slice(-SAVED_MESSAGES), day, turnsToday };
    return db.insert(chats).values({ userId: user.id, ...values }).onConflictDoUpdate({ target: chats.userId, set: values }).then(() => undefined);
  };
  const messages = [...((chat?.messages ?? []) as UIMessage[]), { id: generateId(), role: "user" as const, parts: [{ type: "text" as const, text }] }];
  await save(messages);
  return createUIMessageStreamResponse({ stream: runTurn({ db, user, model: getGenieModel(), messages, action, abortSignal: request.signal, onEnd: save }) });
});

/** Starts over: clears the conversation and the cart. */
export const DELETE = route(async (request) => {
  const { db, user } = await requireUser(request);
  await clearCart(db, user.id);
  await db.update(chats).set({ messages: [] }).where(eq(chats.userId, user.id));
  return { ok: true };
});
