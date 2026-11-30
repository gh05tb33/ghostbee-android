/**
 * In-app update: WHEN to look for a new GhostBee and what latest.json may say (pure, tested in
 * test/update.test.ts). Downloading, verifying and installing is native
 * (modules/ghost-update): the pinned signing certificate there is the trust anchor, never
 * latest.json.
 *
 * - The check is one GET of https://ghostbee.io/download/latest.json: no query, no custom header,
 *   no cookie, no cache, nothing about the phone or the account. Automatic at most once per 24 h
 *   (on start or when the app comes back), switchable off in Settings; or by hand
 *   (Settings › About › Check for updates).
 * - "Later" snoozes that version for 3 days; a newer version shows again at once.
 */

export const LATEST_URL = 'https://ghostbee.io/download/latest.json';
export const DOWNLOAD_PREFIX = 'https://ghostbee.io/download/';
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;
/** Same cap as the native module (MAX_BYTES). */
export const MAX_APK_BYTES = 64 * 1024 * 1024;
/** latest.json is a few hundred bytes; more than this is not ours. */
export const MAX_LATEST_BYTES = 32 * 1024;
export const CHECK_TIMEOUT_MS = 15_000;
/** A release note longer than this is cut (the sheet is compact). */
export const MAX_NOTE_CHARS = 400;

const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const CERT_RE = /^[0-9A-F]{2}(?::[0-9A-F]{2}){31}$/;
const APK_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}\.apk$/;
const LOCALE_RE = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

export interface LatestRelease {
  version: string;
  versionCode: number;
  size: number;
  /** Lower-case hex. */
  sha256: string;
  /** Upper-case hex with colons, as latest.json has it; null when missing. */
  certSha256: string | null;
  url: string;
  releasedAt: string | null;
  /** Optional per-locale release notes ({ en: "…", de: "…" }). */
  notes: Record<string, string>;
}

export interface UpdatePrefs {
  /** Automatic check on start / resume (default on). */
  auto: boolean;
  /** Last completed check (ms); offline attempts don't count. */
  lastCheckAt: number | null;
  /** "Later" on this versionCode until `until` (ms). */
  snoozed: { versionCode: number; until: number } | null;
  /** The versionCode seen at the last start (for "Updated to X.Y.Z"). */
  lastVersionCode: number | null;
}

export const DEFAULT_PREFS: UpdatePrefs = {
  auto: true,
  lastCheckAt: null,
  snoozed: null,
  lastVersionCode: null,
};

const isInt = (v: unknown, min = 0): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min;

/** Stored prefs (JSON) → prefs; anything unreadable falls back to the defaults. */
export function parsePrefs(raw: string | null | undefined): UpdatePrefs {
  if (!raw) return { ...DEFAULT_PREFS };
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return { ...DEFAULT_PREFS };
  }
  if (!v || typeof v !== 'object') return { ...DEFAULT_PREFS };
  const o = v as Record<string, unknown>;
  const s = o.snoozed as Record<string, unknown> | null | undefined;
  return {
    auto: typeof o.auto === 'boolean' ? o.auto : true,
    lastCheckAt: isInt(o.lastCheckAt) ? o.lastCheckAt : null,
    snoozed:
      s && typeof s === 'object' && isInt(s.versionCode, 1) && isInt(s.until)
        ? { versionCode: s.versionCode, until: s.until }
        : null,
    lastVersionCode: isInt(o.lastVersionCode, 1) ? o.lastVersionCode : null,
  };
}

/**
 * `<prefix><name>.apk` with one of the allowed prefixes, nothing else: no query, fragment,
 * credentials, port, other host, sub-path or `..`. Same rule as the native isAllowedUrl.
 */
export function isAllowedApkUrl(url: unknown, prefixes: readonly string[] = [DOWNLOAD_PREFIX]) {
  if (typeof url !== 'string') return false;
  const prefix = prefixes.find((p) => url.startsWith(p));
  if (!prefix) return false;
  const name = url.slice(prefix.length);
  return APK_NAME_RE.test(name) && !name.includes('..');
}

/** Upper-case hex with colons ("A3:32:…"), from either form; null when it is not a SHA-256. */
export function normalizeCert(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const hex = v.replace(/:/g, '').trim().toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(hex)) return null;
  return hex.match(/.{2}/g)!.join(':');
}

function parseNotes(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, text] of Object.entries(v as Record<string, unknown>)) {
    if (!LOCALE_RE.test(k) || typeof text !== 'string') continue;
    const s = text.trim();
    if (!s) continue;
    out[k] = s.length > MAX_NOTE_CHARS ? `${s.slice(0, MAX_NOTE_CHARS - 1).trimEnd()}…` : s;
  }
  return out;
}

/** latest.json → a release, or null when anything required is missing or out of bounds. */
export function parseLatest(
  body: unknown,
  prefixes: readonly string[] = [DOWNLOAD_PREFIX],
): LatestRelease | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const o = body as Record<string, unknown>;
  if (typeof o.version !== 'string' || !VERSION_RE.test(o.version)) return null;
  if (!isInt(o.versionCode, 1)) return null;
  if (!isInt(o.size, 1) || o.size > MAX_APK_BYTES) return null;
  if (typeof o.sha256 !== 'string' || !SHA_RE.test(o.sha256.toLowerCase())) return null;
  if (!isAllowedApkUrl(o.url, prefixes)) return null;
  let cert: string | null = null;
  if (o.certSha256 !== undefined && o.certSha256 !== null) {
    if (typeof o.certSha256 !== 'string' || !CERT_RE.test(o.certSha256.toUpperCase())) return null;
    cert = o.certSha256.toUpperCase();
  }
  const releasedAt =
    typeof o.releasedAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.releasedAt)
      ? o.releasedAt
      : null;
  return {
    version: o.version,
    versionCode: o.versionCode,
    size: o.size,
    sha256: o.sha256.toLowerCase(),
    certSha256: cert,
    url: o.url as string,
    releasedAt,
    notes: parseNotes(o.notes),
  };
}

/** The automatic check runs: switched on, and none in the last 24 h (or the clock went back). */
export function dueForAutoCheck(prefs: UpdatePrefs, now: number): boolean {
  if (!prefs.auto) return false;
  if (prefs.lastCheckAt === null) return true;
  if (prefs.lastCheckAt > now) return true;
  return now - prefs.lastCheckAt >= CHECK_INTERVAL_MS;
}

export function isSnoozed(prefs: UpdatePrefs, versionCode: number, now: number): boolean {
  const s = prefs.snoozed;
  // A snooze more than 3 days in the future means the clock went back: ignore it.
  return !!s && s.versionCode === versionCode && now < s.until && s.until - now <= SNOOZE_MS;
}

export function snooze(prefs: UpdatePrefs, versionCode: number, now: number): UpdatePrefs {
  return { ...prefs, snoozed: { versionCode, until: now + SNOOZE_MS } };
}

/** latest.json's certificate (when it has one) agrees with the pinned one. */
export function certConsistent(latest: LatestRelease, pinned: string): boolean {
  if (!latest.certSha256) return true;
  return normalizeCert(latest.certSha256) === normalizeCert(pinned);
}

/** The note for this locale, else English, else none. */
export function notesFor(latest: LatestRelease, locale: string): string | null {
  return latest.notes[locale] ?? latest.notes[locale.split('-')[0]!] ?? latest.notes.en ?? null;
}

export type CheckOutcome =
  | { kind: 'available'; latest: LatestRelease }
  | { kind: 'snoozed'; latest: LatestRelease }
  | { kind: 'current'; latest: LatestRelease }
  | { kind: 'error'; reason: 'offline' | 'http' | 'malformed' | 'cert' };

export interface CheckOptions {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  installedCode: number;
  prefs: UpdatePrefs;
  now: number;
  /** By hand: ignores the snooze. */
  manual?: boolean;
  /** The pinned certificate (native); latest.json must not name another one. */
  pinnedCert?: string | null;
  url?: string;
  prefixes?: readonly string[];
  timeoutMs?: number;
}

/**
 * One check. Returns the outcome and the prefs to store (lastCheckAt is set unless the phone was
 * offline). Never throws.
 */
export async function checkForUpdate(
  o: CheckOptions,
): Promise<{ outcome: CheckOutcome; prefs: UpdatePrefs }> {
  const url = o.url ?? LATEST_URL;
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), o.timeoutMs ?? CHECK_TIMEOUT_MS)
    : null;
  const done = (outcome: CheckOutcome, counted = true) => ({
    outcome,
    prefs: counted ? { ...o.prefs, lastCheckAt: o.now } : o.prefs,
  });
  let text: string;
  try {
    let res: Response;
    try {
      // GET, no headers of our own, no cookies, no HTTP cache.
      res = await o.fetch(url, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        ...(controller ? { signal: controller.signal } : {}),
      });
    } catch {
      return done({ kind: 'error', reason: 'offline' }, false);
    }
    if (!res.ok) return done({ kind: 'error', reason: 'http' });
    try {
      text = await res.text();
    } catch {
      return done({ kind: 'error', reason: 'offline' }, false);
    }
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (text.length > MAX_LATEST_BYTES) return done({ kind: 'error', reason: 'malformed' });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return done({ kind: 'error', reason: 'malformed' });
  }
  const latest = parseLatest(body, o.prefixes);
  if (!latest) return done({ kind: 'error', reason: 'malformed' });
  if (o.pinnedCert && !certConsistent(latest, o.pinnedCert))
    return done({ kind: 'error', reason: 'cert' });
  if (latest.versionCode <= o.installedCode) return done({ kind: 'current', latest });
  if (!o.manual && isSnoozed(o.prefs, latest.versionCode, o.now))
    return done({ kind: 'snoozed', latest });
  return done({ kind: 'available', latest });
}
