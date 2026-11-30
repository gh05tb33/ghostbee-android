/** `/ghost/plans` loaded once per app run (the API caches it 5 min) and shared by the plan screens. */
import type { GhostPlansResponse } from '@ghostbee/shared/ghost';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { api } from '../platform/api';

interface PlansValue {
  data: GhostPlansResponse | null;
  error: unknown;
  loading: boolean;
  reload: () => void;
}

const Ctx = createContext<PlansValue | null>(null);

export function PlansProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<GhostPlansResponse | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    api
      .plans()
      .then(setData)
      .catch(setError)
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => reload(), [reload]);
  const value = useMemo(() => ({ data, error, loading, reload }), [data, error, loading, reload]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePlans(): PlansValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePlans outside PlansProvider');
  return v;
}
