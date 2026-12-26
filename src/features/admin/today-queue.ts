export const HOLD_WARNING_MS = 72 * 60 * 60 * 1000;

/** Requests that still wait for a staff decision. */
export const awaitingDecision = <T extends { status: string }>(requests: readonly T[]) => requests.filter(item => item.status === "submitted" || item.status === "reviewing");

/** Active holds that are expired or expire within 72h; unparseable dates are ignored, not hidden as "not due". */
export function expiringHolds<T extends { status: string; expiresAt: string }>(holds: readonly T[], now: number) {
  return holds.flatMap(hold => {
    const expires = Date.parse(hold.expiresAt);
    return hold.status === "active" && Number.isFinite(expires) && expires - now < HOLD_WARNING_MS ? [{ hold, expired: expires <= now }] : [];
  });
}
