/**
 * A tiny stack navigator (no navigation library: fewer native modules to audit). Hardware / gesture
 * back pops the stack; at the root it leaves the app as usual. Screens receive typed params.
 */
import type { GhostOrder } from '@ghostbee/shared/ghost';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler } from 'react-native';

export type Tab = 'plans' | 'esims' | 'account' | 'settings';

export type Route =
  | { name: 'welcome' }
  /**
   * `words`: the handle was taken after the phrase was confirmed; the same phrase is kept for the
   * next handle (the user already wrote it down), so the phrase screens are skipped.
   */
  | { name: 'handle'; error?: 'unavailable'; words?: string[]; checked?: boolean }
  | { name: 'phrase'; handle: string }
  /** `checked`: the optional 3-word check was done (lib/phrase-check.ts). */
  | { name: 'signup'; handle: string; words: string[]; checked?: boolean }
  | { name: 'restore' }
  | { name: 'passkeySetup' }
  | { name: 'tabs'; tab: Tab }
  | { name: 'destination'; id: string }
  /** `days`: a Nonstop length (planId is then one of the destination's Nonstop plans). */
  | { name: 'checkout'; destinationId: string; planId: string; days?: number }
  | { name: 'nonstop'; id: string }
  | { name: 'credit' }
  /** Top up credit; `amountCents` preselects an amount (e.g. the suggested one at checkout). */
  | { name: 'topup'; amountCents?: number }
  | { name: 'order'; id: string; initial?: GhostOrder }
  | { name: 'rotate' }
  /** Prove the recovery phrase (optional reminder, lib/phrase-check.ts). */
  | { name: 'checkPhrase' }
  /** `return`: back to the screen that asked (it retries the action itself). */
  | { name: 'reauth'; next: 'delete' | 'passkey' | 'return' }
  | { name: 'delete' }
  /** Settings › Live wallpapers. */
  | { name: 'wallpapers' };

export interface Nav {
  route: Route;
  depth: number;
  push: (r: Route) => void;
  replace: (r: Route) => void;
  /** Clears the stack (drops every param, e.g. a phrase held in memory). */
  reset: (r: Route) => void;
  back: () => boolean;
}

const Ctx = createContext<Nav | null>(null);

/**
 * System Back on a stack: the stack without its top screen, or null on the root screen (Plans tab,
 * Welcome…), where Back leaves the app (Android's default: to the background).
 */
export function backOf(stack: readonly Route[]): Route[] | null {
  return stack.length > 1 ? stack.slice(0, -1) : null;
}

export function NavProvider({ initial, children }: { initial: Route; children: ReactNode }) {
  const [stack, setStack] = useState<Route[]>([initial]);
  const depth = useRef(1);
  depth.current = stack.length;
  const push = useCallback((r: Route) => setStack((s) => [...s, r]), []);
  const replace = useCallback((r: Route) => setStack((s) => [...s.slice(0, -1), r]), []);
  const reset = useCallback((r: Route) => setStack([r]), []);
  const back = useCallback(() => {
    if (depth.current <= 1) return false;
    depth.current -= 1;
    setStack((s) => backOf(s) ?? s);
    return true;
  }, []);
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', back);
    return () => sub.remove();
  }, [back]);
  const value = useMemo<Nav>(
    () => ({ route: stack[stack.length - 1]!, depth: stack.length, push, replace, reset, back }),
    [stack, push, replace, reset, back],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useNav(): Nav {
  const v = useContext(Ctx);
  if (!v) throw new Error('useNav outside NavProvider');
  return v;
}
