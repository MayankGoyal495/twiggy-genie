export { rupees } from "@/domain/money";

/** A refusal from the server. The code lets a screen react; the message is written for people. */
export class ApiError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

export async function api<T>(path: string, method: "GET" | "POST" | "PUT" | "DELETE" = "GET", body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => { throw new ApiError("You seem to be offline. Check your connection and try again."); });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(data?.error?.message ?? "Something went wrong. Please try again.", data?.error?.code);
  return data as T;
}

export const messageOf = (error: unknown) => (error instanceof ApiError ? error.message : "Something went wrong. Please try again.");
export const words = (tag: string) => tag.replaceAll("_", " ");
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
