/** The signed-in handle's phrase-check state (lib/phrase-check.ts), live across screens. */
import { useEffect, useSyncExternalStore } from 'react';
import { type PhraseCheckState, UNCHECKED } from '../lib/phrase-check';
import { phraseCheckStore } from '../platform/storage';
import { useSession } from './session';

export function usePhraseCheck(): { handle: string | null; state: PhraseCheckState | null } {
  const { session } = useSession();
  const handle = session?.handle ?? null;
  useEffect(() => {
    if (handle) void phraseCheckStore.load(handle);
  }, [handle]);
  const state = useSyncExternalStore(phraseCheckStore.subscribe, () =>
    handle ? phraseCheckStore.peek(handle) : null,
  );
  return { handle, state: handle ? state : null };
}

export { phraseCheckStore, UNCHECKED };
