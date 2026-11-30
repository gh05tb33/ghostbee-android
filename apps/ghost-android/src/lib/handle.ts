/** Handle rules of the API (GHOST_HANDLE_RE, reserved words), with live hints while typing. */
import { GHOST_HANDLE_RE, isReservedGhostHandle } from '@ghostbee/shared/ghost';

export type HandleIssue = 'short' | 'long' | 'chars' | 'reserved';

export interface HandleCheck {
  /** Trimmed, lower case: what is sent (the server lower-cases too). */
  value: string;
  ok: boolean;
  issues: HandleIssue[];
}

export const normaliseHandle = (input: string) => input.trim().toLowerCase();

export function checkHandle(input: string): HandleCheck {
  const value = normaliseHandle(input);
  const issues: HandleIssue[] = [];
  if (value.length < 3) issues.push('short');
  if (value.length > 24) issues.push('long');
  if (/[^a-z0-9_-]/.test(value)) issues.push('chars');
  if (!issues.length && isReservedGhostHandle(value)) issues.push('reserved');
  return { value, ok: issues.length === 0 && GHOST_HANDLE_RE.test(value), issues };
}
