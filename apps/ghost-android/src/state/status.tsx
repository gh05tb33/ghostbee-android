/**
 * The header status (`GET /ghost/status`): loaded when signed in, again whenever the app comes
 * to the foreground and every 5 minutes while it stays there; nothing runs in the background.
 * Screens call `refresh()` after something changed (an order fulfilled, a plan bought).
 */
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
import { AppState } from 'react-native';
import { STATUS_REFRESH_MS, type StatusEsim } from '../lib/status';
import { api } from '../platform/api';
import { useSession } from './session';

interface StatusValue {
  esim: StatusEsim | null;
  refresh: () => void;
}

const Ctx = createContext<StatusValue>({ esim: null, refresh: () => {} });

export function StatusProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const [esim, setEsim] = useState<StatusEsim | null>(null);
  const signedIn = Boolean(session);
  const seq = useRef(0);
  const refresh = useCallback(() => {
    if (!signedIn) {
      setEsim(null);
      return;
    }
    const n = ++seq.current;
    api
      .status()
      .then((r) => {
        if (n === seq.current) setEsim(r.esim);
      })
      // A failed check keeps the last state (offline, 5xx); a 401 is handled by the screens.
      .catch(() => {});
  }, [signedIn]);

  useEffect(() => {
    if (!signedIn) {
      setEsim(null);
      return;
    }
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      refresh();
      if (!timer) timer = setInterval(refresh, STATUS_REFRESH_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    if (AppState.currentState !== 'background') start();
    const sub = AppState.addEventListener('change', (s) => (s === 'active' ? start() : stop()));
    return () => {
      stop();
      sub.remove();
    };
  }, [signedIn, refresh]);

  const value = useMemo(() => ({ esim, refresh }), [esim, refresh]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useStatus = () => useContext(Ctx);
