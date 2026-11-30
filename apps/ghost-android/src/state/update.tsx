/**
 * In-app update state (ADR 0135 amendment 2026-11-30). The automatic check runs on start and when
 * the app comes back to the foreground, at most once per 24 h, unless switched off in Settings;
 * Settings › About also has "Check for updates". A newer versionCode opens the update sheet
 * (ui/update-sheet.tsx): Update downloads and verifies the APK natively (modules/ghost-update),
 * then asks for "Install unknown apps" if GhostBee doesn't have it yet (re-checked when you come
 * back from Settings), then hands the file to the system installer. Later snoozes that version for
 * 3 days. Nothing runs in the background.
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
import {
  type CheckOutcome,
  checkForUpdate,
  DEFAULT_PREFS,
  dueForAutoCheck,
  type LatestRelease,
  snooze,
  type UpdatePrefs,
} from '../lib/update';
import {
  loadUpdatePrefs,
  saveUpdatePrefs,
  UPDATE_LATEST_URL,
  UPDATE_PREFIXES,
  updateNative,
} from '../platform/update';

/** i18n keys under `update.errors`. */
export type UpdateErrorKey =
  | 'network'
  | 'http'
  | 'hash'
  | 'size'
  | 'cert'
  | 'package'
  | 'downgrade'
  | 'unreadable'
  | 'url'
  | 'install'
  | 'blocked'
  | 'storage'
  | 'malformed'
  | 'generic';

export type UpdatePhase =
  | { name: 'idle' }
  | { name: 'available'; latest: LatestRelease; notice?: 'cancelled' }
  | { name: 'downloading'; latest: LatestRelease; received: number; total: number }
  | { name: 'verifying'; latest: LatestRelease }
  | { name: 'permission'; latest: LatestRelease; settingsFailed?: boolean }
  | { name: 'installing'; latest: LatestRelease; waiting: boolean }
  | { name: 'error'; latest: LatestRelease; key: UpdateErrorKey }
  | { name: 'updated'; version: string };

/** Result of the last check by hand (Settings › About). */
export type ManualState =
  | { name: 'idle' }
  | { name: 'checking' }
  | { name: 'current' }
  | { name: 'available' }
  | { name: 'error'; cause: 'offline' | 'http' | 'malformed' | 'cert' };

interface UpdateValue {
  phase: UpdatePhase;
  manual: ManualState;
  prefs: UpdatePrefs;
  installedVersion: string | null;
  supported: boolean;
  check: () => Promise<void>;
  setAuto: (on: boolean) => void;
  update: () => void;
  later: () => void;
  cancel: () => void;
  openSettings: () => void;
  dismiss: () => void;
}

const noop = () => {};
const Ctx = createContext<UpdateValue>({
  phase: { name: 'idle' },
  manual: { name: 'idle' },
  prefs: DEFAULT_PREFS,
  installedVersion: null,
  supported: false,
  check: async () => {},
  setAuto: noop,
  update: noop,
  later: noop,
  cancel: noop,
  openSettings: noop,
  dismiss: noop,
});

const ERROR_KEYS = new Set<string>([
  'network',
  'http',
  'hash',
  'size',
  'cert',
  'package',
  'downgrade',
  'unreadable',
  'url',
  'install',
  'storage',
]);

/** A native rejection / install failure code → an i18n key. */
export function errorKeyOf(code: unknown): UpdateErrorKey {
  const c = typeof code === 'string' ? code : '';
  if (ERROR_KEYS.has(c)) return c as UpdateErrorKey;
  if (c === 'blocked') return 'blocked';
  if (c === 'not_verified' || c === 'conflict' || c === 'incompatible' || c === 'invalid')
    return 'install';
  return 'generic';
}

const codeOf = (e: unknown) => (e && typeof e === 'object' ? (e as { code?: unknown }).code : null);

export function UpdateProvider({ children }: { children: ReactNode }) {
  const native = updateNative;
  const [phase, setPhase] = useState<UpdatePhase>({ name: 'idle' });
  const [manual, setManual] = useState<ManualState>({ name: 'idle' });
  const [prefs, setPrefs] = useState<UpdatePrefs>(DEFAULT_PREFS);
  const [installed, setInstalled] = useState<{ versionCode: number; versionName: string } | null>(
    null,
  );
  const prefsRef = useRef(prefs);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const pinned = useRef<string | null>(null);
  const running = useRef(false);

  const storePrefs = useCallback((p: UpdatePrefs) => {
    prefsRef.current = p;
    setPrefs(p);
    void saveUpdatePrefs(p);
  }, []);

  const runCheck = useCallback(
    async (byHand: boolean): Promise<CheckOutcome | null> => {
      if (!native || running.current) return null;
      const me = installed ?? (await native.installed().catch(() => null));
      if (!me) return null;
      running.current = true;
      try {
        const { outcome, prefs: next } = await checkForUpdate({
          fetch: (u, init) => fetch(u, init),
          url: UPDATE_LATEST_URL,
          prefixes: UPDATE_PREFIXES,
          installedCode: me.versionCode,
          prefs: prefsRef.current,
          now: Date.now(),
          manual: byHand,
          pinnedCert: pinned.current,
        });
        storePrefs(next);
        if (outcome.kind === 'available') {
          const busy = phaseRef.current.name;
          // Don't interrupt a download or install that is already running.
          if (busy === 'idle' || busy === 'updated' || busy === 'available' || busy === 'error')
            setPhase({ name: 'available', latest: outcome.latest });
        }
        return outcome;
      } finally {
        running.current = false;
      }
    },
    [installed, storePrefs],
  );

  // Boot: prefs, installed version, pinned cert; "Updated to X" once after an update; leftover
  // files from an interrupted update are deleted; then the automatic check if it is due.
  useEffect(() => {
    if (!native) return;
    let live = true;
    void (async () => {
      const [p, me, cert] = await Promise.all([
        loadUpdatePrefs(),
        native.installed().catch(() => null),
        native.pinnedCert().catch(() => null),
      ]);
      void native.cleanup().catch(() => {});
      if (!live) return;
      pinned.current = cert;
      setInstalled(me);
      let next = p;
      if (me && p.lastVersionCode !== me.versionCode) {
        if (p.lastVersionCode !== null && me.versionCode > p.lastVersionCode)
          setPhase({ name: 'updated', version: me.versionName });
        next = { ...p, lastVersionCode: me.versionCode, snoozed: null };
        storePrefs(next);
      } else {
        prefsRef.current = p;
        setPrefs(p);
      }
    })();
    return () => {
      live = false;
    };
  }, [storePrefs]);

  // Automatic check: once the installed version is known, and on every return to the foreground
  // (lib/update.ts dueForAutoCheck decides).
  useEffect(() => {
    if (!native || !installed) return;
    const maybe = () => {
      if (dueForAutoCheck(prefsRef.current, Date.now())) void runCheck(false);
    };
    if (AppState.currentState === 'active') maybe();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') maybe();
    });
    return () => sub.remove();
  }, [installed, runCheck]);

  const install = useCallback(async (latest: LatestRelease) => {
    if (!native) return;
    try {
      const r = await native.install();
      if (r === 'needs_permission') setPhase({ name: 'permission', latest });
      // The installer's "pending" status can arrive before this resolves: keep it.
      else
        setPhase((p) =>
          p.name === 'installing' || p.name === 'updated'
            ? p
            : { name: 'installing', latest, waiting: false },
        );
    } catch (e) {
      setPhase({ name: 'error', latest, key: errorKeyOf(codeOf(e)) });
    }
  }, []);

  // Native events: download progress and installer status.
  useEffect(() => {
    if (!native) return;
    const a = native.addListener('onProgress', ({ received, total }) => {
      const p = phaseRef.current;
      if (p.name === 'downloading')
        setPhase(
          received >= total ? { name: 'verifying', latest: p.latest } : { ...p, received, total },
        );
    });
    const b = native.addListener('onInstallStatus', ({ status, code }) => {
      const p = phaseRef.current;
      const latest = 'latest' in p ? p.latest : null;
      if (!latest) return;
      if (status === 'pending') setPhase({ name: 'installing', latest, waiting: true });
      else if (status === 'success') setPhase({ name: 'updated', version: latest.version });
      else if (code === 'aborted') setPhase({ name: 'available', latest, notice: 'cancelled' });
      else setPhase({ name: 'error', latest, key: errorKeyOf(code) });
    });
    return () => {
      a.remove();
      b.remove();
    };
  }, []);

  // Back from Settings › Install unknown apps: allowed now → install.
  useEffect(() => {
    if (!native) return;
    const sub = AppState.addEventListener('change', (s) => {
      const p = phaseRef.current;
      if (s !== 'active' || p.name !== 'permission') return;
      void native.canInstall().then((ok) => {
        if (ok && phaseRef.current.name === 'permission') void install(p.latest);
      });
    });
    return () => sub.remove();
  }, [install]);

  const update = useCallback(() => {
    const p = phaseRef.current;
    if (!native || !('latest' in p)) return;
    if (p.name !== 'available' && p.name !== 'error') return;
    const latest = p.latest;
    setPhase({ name: 'downloading', latest, received: 0, total: latest.size });
    void native
      .download(latest.url, latest.size, latest.sha256, latest.certSha256)
      .then(() => install(latest))
      .catch((e) => {
        const code = codeOf(e);
        if (code === 'cancelled') setPhase({ name: 'available', latest });
        else setPhase({ name: 'error', latest, key: errorKeyOf(code) });
      });
  }, [install]);

  const later = useCallback(() => {
    const p = phaseRef.current;
    if ('latest' in p) {
      if (p.name === 'downloading' || p.name === 'verifying') void native?.cancel();
      storePrefs(snooze(prefsRef.current, p.latest.versionCode, Date.now()));
      if (p.name === 'permission') void native?.cleanup();
    }
    setPhase({ name: 'idle' });
  }, [storePrefs]);

  const cancel = useCallback(() => {
    void native?.cancel();
  }, []);

  const openSettings = useCallback(() => {
    const p = phaseRef.current;
    if (!native || p.name !== 'permission') return;
    void native.openInstallSettings().then((ok) => {
      if (!ok && phaseRef.current.name === 'permission') setPhase({ ...p, settingsFailed: true });
    });
  }, []);

  const dismiss = useCallback(() => setPhase({ name: 'idle' }), []);

  const check = useCallback(async () => {
    setManual({ name: 'checking' });
    const o = await runCheck(true);
    if (!o) return setManual({ name: 'idle' });
    setManual(
      o.kind === 'error'
        ? { name: 'error', cause: o.reason }
        : o.kind === 'current'
          ? { name: 'current' }
          : { name: 'available' },
    );
  }, [runCheck]);

  const setAuto = useCallback(
    (on: boolean) => storePrefs({ ...prefsRef.current, auto: on }),
    [storePrefs],
  );

  const value = useMemo<UpdateValue>(
    () => ({
      phase,
      manual,
      prefs,
      installedVersion: installed?.versionName ?? null,
      supported: !!native,
      check,
      setAuto,
      update,
      later,
      cancel,
      openSettings,
      dismiss,
    }),
    [phase, manual, prefs, installed, check, setAuto, update, later, cancel, openSettings, dismiss],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useUpdate = () => useContext(Ctx);
