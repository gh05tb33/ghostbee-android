/**
 * An action that needed a fresh sign-in (401 reauth_required): the screen stores what the
 * customer chose, the re-auth screen marks it confirmed, and the screen retries it with the same
 * choices when it shows again. One at a time, in memory only, dropped when it is taken.
 */
export interface PendingAction<T = unknown> {
  /** Which control asked, e.g. `autoExtend:<orderId>`. */
  key: string;
  payload: T;
  /** Set by the re-auth screen after a successful sign-in. */
  confirmed: boolean;
}

let pending: PendingAction | null = null;

export const pendingAction = {
  set<T>(key: string, payload: T): void {
    pending = { key, payload, confirmed: false };
  },
  /** The re-auth screen signed in again: the action may run now. */
  confirm(): void {
    if (pending) pending.confirmed = true;
  },
  /** The stored action for `key` (and forgets it), or null. */
  take<T>(key: string): PendingAction<T> | null {
    if (!pending || pending.key !== key) return null;
    const p = pending as PendingAction<T>;
    pending = null;
    return p;
  },
  clear(): void {
    pending = null;
  },
};
