// @vitest-environment happy-dom
/**
 * The header status refresh rules (src/state/status.tsx): load when signed in, again on every
 * return to the foreground and every 5 minutes while in front; nothing in the background, nothing
 * signed out, a late answer never overwrites a newer one. React DOM + happy-dom stand in for
 * React Native; AppState, the API and the session are fakes.
 */
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const listeners = new Set<(s: string) => void>();
  return {
    listeners,
    appState: { currentState: 'active' as string },
    status: vi.fn(),
    session: {
      current: { token: 'ghost_x', expiresAt: '2099-01-01T00:00:00Z', handle: 'owl' } as unknown,
    },
  };
});

vi.mock('react-native', () => ({
  AppState: {
    get currentState() {
      return h.appState.currentState;
    },
    addEventListener: (_e: string, fn: (s: string) => void) => {
      h.listeners.add(fn);
      return { remove: () => h.listeners.delete(fn) };
    },
  },
}));
vi.mock('../src/platform/api', () => ({ api: { status: h.status } }));
vi.mock('../src/state/session', () => ({ useSession: () => ({ session: h.session.current }) }));

const { StatusProvider, useStatus } = await import('../src/state/status');
const { STATUS_REFRESH_MS } = await import('../src/lib/status');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const esim = (state: string, orderNumber = 'GB-1') => ({
  orderId: '7f0e1d2c-3b4a-4596-8877-665544332211',
  orderNumber,
  state,
  stateUpdatedAt: null,
  destination: { id: 'c:es', name: 'Spain' },
  planKind: 'data',
  planLabel: 'Spain · 5 GB · 30 days',
  dataTotalMb: 5120,
  dataUsedMb: 0,
  dataLeftMb: 5120,
  dailyMb: null,
  expiresAt: null,
  usageAt: null,
});

let seen: { esim: unknown; refresh: () => void } | null = null;
function Probe() {
  seen = useStatus();
  return null;
}

let root: Root;
let el: HTMLElement;
const render = async () => {
  await act(async () => {
    root.render(createElement(StatusProvider, null, createElement(Probe) as ReactNode));
  });
};
const setAppState = async (s: string) => {
  h.appState.currentState = s;
  await act(async () => {
    for (const fn of [...h.listeners]) fn(s);
  });
};
const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

beforeEach(() => {
  vi.useFakeTimers();
  h.status.mockReset();
  h.status.mockResolvedValue({ esim: esim('active') });
  h.appState.currentState = 'active';
  h.session.current = { token: 'ghost_x', expiresAt: '2099-01-01T00:00:00Z', handle: 'owl' };
  h.listeners.clear();
  el = document.createElement('div');
  root = createRoot(el);
  seen = null;
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
});

describe('header status refresh', () => {
  it('loads once when signed in and in front, then every 5 minutes', async () => {
    await render();
    expect(h.status).toHaveBeenCalledTimes(1);
    expect((seen!.esim as { state: string }).state).toBe('active');
    await advance(STATUS_REFRESH_MS - 1);
    expect(h.status).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(h.status).toHaveBeenCalledTimes(2);
    await advance(2 * STATUS_REFRESH_MS);
    expect(h.status).toHaveBeenCalledTimes(4);
  });

  it('never asks while the app is in the background, and refreshes on return', async () => {
    await render();
    await setAppState('background');
    await advance(3 * STATUS_REFRESH_MS);
    expect(h.status).toHaveBeenCalledTimes(1);
    await setAppState('active');
    expect(h.status).toHaveBeenCalledTimes(2);
    await advance(STATUS_REFRESH_MS);
    expect(h.status).toHaveBeenCalledTimes(3);
  });

  it('starts nothing when it mounts in the background (until the app comes to the front)', async () => {
    h.appState.currentState = 'background';
    await render();
    await advance(2 * STATUS_REFRESH_MS);
    expect(h.status).not.toHaveBeenCalled();
    await setAppState('active');
    expect(h.status).toHaveBeenCalledTimes(1);
  });

  it('an "inactive" blip (notification shade) stops the timer; only "active" restarts it', async () => {
    await render();
    await setAppState('inactive');
    await advance(2 * STATUS_REFRESH_MS);
    expect(h.status).toHaveBeenCalledTimes(1);
    await setAppState('active');
    expect(h.status).toHaveBeenCalledTimes(2);
  });

  it('several foreground events in a row keep a single 5-minute timer', async () => {
    await render();
    await setAppState('active');
    await setAppState('active');
    expect(h.status).toHaveBeenCalledTimes(3);
    await advance(STATUS_REFRESH_MS);
    expect(h.status).toHaveBeenCalledTimes(4);
  });

  it('signed out: no requests, no timer, the status is cleared', async () => {
    h.session.current = null;
    await render();
    await advance(2 * STATUS_REFRESH_MS);
    expect(h.status).not.toHaveBeenCalled();
    expect(seen!.esim).toBeNull();
    await act(async () => seen!.refresh());
    expect(h.status).not.toHaveBeenCalled();
  });

  it('keeps the last status when a refresh fails (offline)', async () => {
    await render();
    h.status.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'network_error' }));
    await advance(STATUS_REFRESH_MS);
    expect((seen!.esim as { state: string }).state).toBe('active');
  });

  it('a slow older answer never overwrites a newer one', async () => {
    let resolveSlow!: (v: unknown) => void;
    h.status
      .mockReset()
      .mockImplementationOnce(() => new Promise((r) => (resolveSlow = r)))
      .mockResolvedValueOnce({ esim: esim('active', 'NEW') });
    await render();
    await act(async () => seen!.refresh());
    expect((seen!.esim as { orderNumber: string }).orderNumber).toBe('NEW');
    await act(async () => resolveSlow({ esim: esim('ready', 'OLD') }));
    expect((seen!.esim as { orderNumber: string }).orderNumber).toBe('NEW');
  });

  it('removes its AppState listener and timer on unmount', async () => {
    await render();
    expect(h.listeners.size).toBe(1);
    await act(async () => root.unmount());
    expect(h.listeners.size).toBe(0);
    await advance(3 * STATUS_REFRESH_MS);
    expect(h.status).toHaveBeenCalledTimes(1);
    root = createRoot(el);
  });
});
