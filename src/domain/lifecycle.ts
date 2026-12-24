import type { OrderStatus } from "./types";

/**
 * The order simulator. Status is a function of elapsed time, so it needs no
 * background process and survives a serverless host going to sleep.
 */
export const TIMELINE: readonly { status: OrderStatus; atSecond: number }[] = [
  { status: "PLACED", atSecond: 0 },
  { status: "ACCEPTED", atSecond: 20 },
  { status: "PREPARING", atSecond: 45 },
  { status: "OUT_FOR_DELIVERY", atSecond: 90 },
  { status: "DELIVERED", atSecond: 150 },
];

export const CANCELLABLE: readonly OrderStatus[] = ["PLACED", "ACCEPTED"];

/** Every step reached so far, with the moment it happened. */
export function stepsReached(placedAt: Date, now: Date): { status: OrderStatus; at: Date }[] {
  const elapsed = (now.getTime() - placedAt.getTime()) / 1000;
  return TIMELINE.filter((step) => elapsed >= step.atSecond || step.atSecond === 0).map((step) => ({
    status: step.status,
    at: new Date(placedAt.getTime() + step.atSecond * 1000),
  }));
}
