/**
 * Session context: the stored Ghost token (encrypted, platform/storage), sign-in / sign-out. A 401
 * on an authenticated route means the token is gone (expired, revoked elsewhere): the app forgets
 * it and returns to the welcome screen.
 */
import type { GhostSessionToken } from '@ghostbee/shared/ghost';
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from 'react';
import type { StoredSession } from '../lib/session-store';
import { api } from '../platform/api';
import { sessionStore } from '../platform/storage';

export interface SessionValue {
  session: StoredSession | null;
  /** Store a fresh token (signup / sign-in / re-auth). */
  signedIn: (t: GhostSessionToken) => Promise<void>;
  /** Forget the token locally (after a server sign-out, deletion or a 401). */
  forget: () => Promise<void>;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({
  initial,
  children,
}: {
  initial: StoredSession | null;
  children: ReactNode;
}) {
  const [session, setSession] = useState(initial);
  const signedIn = useCallback(async (t: GhostSessionToken) => {
    const s = { token: t.token, expiresAt: t.expiresAt, handle: t.account.handle };
    await sessionStore.save(s);
    setSession(s);
  }, []);
  const forget = useCallback(async () => {
    await sessionStore.clear();
    setSession(null);
  }, []);
  const value = useMemo(() => ({ session, signedIn, forget }), [session, signedIn, forget]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession outside SessionProvider');
  return v;
}

export { api };
