import type { GhostPow } from '@ghostbee/shared/ghost';
import { useCallback, useEffect, useRef, useState } from 'react';
import { PowAborted, solvePow } from '../crypto/ghost-proto';
import { isUnauthorized } from '../lib/errors';
import { api } from '../platform/api';
import { useSession } from './session';

/** Loads once on mount (and on `reload`); a 401 signs out. */
export function useLoad<T>(fn: () => Promise<T>) {
  const { forget } = useSession();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const reload = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const v = await fnRef.current();
      if (alive.current) setData(v);
      return v;
    } catch (e) {
      if (isUnauthorized(e)) await forget();
      if (alive.current) setError(e);
      return null;
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [forget]);
  useEffect(() => {
    alive.current = true;
    void reload();
    return () => {
      alive.current = false;
    };
  }, [reload]);
  return { data, error, loading, reload, setData };
}

/** A clock that ticks every `ms` while mounted. */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export const isPowAbort = (e: unknown) => e instanceof PowAborted;

export type PowAction = 'signup' | 'signin' | 'checkout';

/**
 * Fetches a fresh challenge and solves it in chunks, exposing progress (0…1) and `cancel()`
 * (the pending `solve()` then rejects with PowAborted).
 */
export function usePow() {
  const [progress, setProgress] = useState<number | null>(null);
  const ctrl = useRef<AbortController | null>(null);
  useEffect(() => () => ctrl.current?.abort(), []);
  const solve = useCallback(async (action: PowAction): Promise<GhostPow> => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setProgress(0);
    try {
      // One challenge per action (difficulty per action; checkout's is bound to the account).
      const challenge =
        action === 'checkout' ? await api.checkoutPow() : await api.pow({ query: { action } });
      const sol = await solvePow(challenge, { onProgress: setProgress, signal: c.signal });
      if (!sol)
        throw Object.assign(new Error('no pow solution'), { status: 422, code: 'captcha_failed' });
      return sol;
    } finally {
      if (ctrl.current === c) setProgress(null);
    }
  }, []);
  const cancel = useCallback(() => ctrl.current?.abort(), []);
  return { solve, progress, cancel };
}
