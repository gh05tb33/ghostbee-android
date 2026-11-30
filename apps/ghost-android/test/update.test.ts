/**
 * In-app update check (src/lib/update.ts): interval, snooze, version comparison, URL allowlist,
 * malformed latest.json, offline, and that the request carries nothing but the GET.
 */
import { describe, expect, it, vi } from 'vitest';
import { SIGNING_CERT_SHA256 } from '../src/lib/config';
import {
  CHECK_INTERVAL_MS,
  certConsistent,
  checkForUpdate,
  DEFAULT_PREFS,
  DOWNLOAD_PREFIX,
  dueForAutoCheck,
  isAllowedApkUrl,
  isSnoozed,
  LATEST_URL,
  MAX_NOTE_CHARS,
  normalizeCert,
  notesFor,
  parseLatest,
  parsePrefs,
  SNOOZE_MS,
  snooze,
  type UpdatePrefs,
} from '../src/lib/update';

const CERT =
  'A3:32:BF:BD:27:51:0C:7C:16:4E:DF:3F:C1:63:96:FC:F1:56:78:B5:32:8C:D1:BF:90:39:13:05:EC:14:CC:53';
const SHA = `${'99a0'.padEnd(60, '0')}cb21`;
const LIVE = {
  version: '0.3.1',
  versionCode: 4,
  size: 25834481,
  sha256: SHA,
  certSha256: CERT,
  url: 'https://ghostbee.io/download/ghostbee-0.3.1.apk',
  releasedAt: '2026-11-30',
};
const NOW = Date.UTC(2026, 10, 30, 12);
const DAY = 24 * 60 * 60 * 1000;

const prefs = (p: Partial<UpdatePrefs> = {}): UpdatePrefs => ({ ...DEFAULT_PREFS, ...p });

function respond(body: unknown, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return vi.fn(async (_url: string, _init: RequestInit) => new Response(text, { status }));
}

describe('constants', () => {
  it('checks exactly ghostbee.io/download/latest.json, once a day, snoozes 3 days', () => {
    expect(LATEST_URL).toBe('https://ghostbee.io/download/latest.json');
    expect(DOWNLOAD_PREFIX).toBe('https://ghostbee.io/download/');
    expect(CHECK_INTERVAL_MS).toBe(DAY);
    expect(SNOOZE_MS).toBe(3 * DAY);
  });
});

describe('interval', () => {
  it('is due on the first start, after 24 h, and when the clock went back', () => {
    expect(dueForAutoCheck(prefs(), NOW)).toBe(true);
    expect(dueForAutoCheck(prefs({ lastCheckAt: NOW - DAY + 1 }), NOW)).toBe(false);
    expect(dueForAutoCheck(prefs({ lastCheckAt: NOW - DAY }), NOW)).toBe(true);
    expect(dueForAutoCheck(prefs({ lastCheckAt: NOW + 5 * DAY }), NOW)).toBe(true);
  });

  it('never runs when the automatic check is off', () => {
    expect(dueForAutoCheck(prefs({ auto: false }), NOW)).toBe(false);
    expect(dueForAutoCheck(prefs({ auto: false, lastCheckAt: NOW - 30 * DAY }), NOW)).toBe(false);
  });
});

describe('snooze', () => {
  it('Later snoozes that version for 3 days only', () => {
    const p = snooze(prefs(), 4, NOW);
    expect(p.snoozed).toEqual({ versionCode: 4, until: NOW + 3 * DAY });
    expect(isSnoozed(p, 4, NOW + 3 * DAY - 1)).toBe(true);
    expect(isSnoozed(p, 4, NOW + 3 * DAY)).toBe(false);
    // A newer version shows at once.
    expect(isSnoozed(p, 5, NOW + 1)).toBe(false);
  });

  it('ignores a snooze that is too far in the future (clock went back)', () => {
    expect(isSnoozed(prefs({ snoozed: { versionCode: 4, until: NOW + 10 * DAY } }), 4, NOW)).toBe(
      false,
    );
  });
});

describe('prefs storage', () => {
  it('round-trips and falls back to defaults (auto on) on anything odd', () => {
    const p = prefs({ auto: false, lastCheckAt: NOW, snoozed: { versionCode: 4, until: NOW } });
    expect(parsePrefs(JSON.stringify(p))).toEqual(p);
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('{')).toEqual(DEFAULT_PREFS);
    expect(parsePrefs('[]').auto).toBe(true);
    expect(parsePrefs('{"auto":"no","lastCheckAt":-1,"snoozed":{"versionCode":0}}')).toEqual(
      DEFAULT_PREFS,
    );
    expect(DEFAULT_PREFS.auto).toBe(true);
  });
});

describe('URL allowlist', () => {
  it.each([
    'https://ghostbee.io/download/ghostbee-0.3.1.apk',
    'https://ghostbee.io/download/ghostbee.apk',
  ])('allows %s', (u) => expect(isAllowedApkUrl(u)).toBe(true));

  it.each([
    'http://ghostbee.io/download/ghostbee-0.3.1.apk',
    'https://ghostbee.io.evil.example/download/ghostbee.apk',
    'https://evil.example/download/ghostbee.apk',
    'https://ghostbee.io:8443/download/ghostbee.apk',
    'https://user@ghostbee.io/download/ghostbee.apk',
    'https://ghostbee.io/download/ghostbee.apk?x=1',
    'https://ghostbee.io/download/ghostbee.apk#x',
    'https://ghostbee.io/download/../ghostbee.apk',
    'https://ghostbee.io/download/sub/ghostbee.apk',
    'https://ghostbee.io/download/ghostbee..apk',
    'https://ghostbee.io/download/ghostbee.zip',
    'https://ghostbee.io/download/.apk',
    'https://GHOSTBEE.IO/download/ghostbee.apk',
    'https://ghostbee.io/Download/ghostbee.apk',
    'https://roambee.io/download/ghostbee.apk',
    '',
    42,
    null,
  ])('refuses %s', (u) => expect(isAllowedApkUrl(u)).toBe(false));

  it('allows an extra prefix only when passed (test builds)', () => {
    const test = 'http://127.0.0.1:8799/download/';
    expect(isAllowedApkUrl(`${test}ghostbee-0.3.1.apk`)).toBe(false);
    expect(isAllowedApkUrl(`${test}ghostbee-0.3.1.apk`, [DOWNLOAD_PREFIX, test])).toBe(true);
  });
});

describe('latest.json', () => {
  it('reads the live format', () => {
    const r = parseLatest(LIVE);
    expect(r).toEqual({ ...LIVE, notes: {} });
  });

  it('accepts a missing certSha256 and releasedAt (backward compatible)', () => {
    const { certSha256: _c, releasedAt: _r, ...min } = LIVE;
    expect(parseLatest(min)).toMatchObject({ certSha256: null, releasedAt: null });
  });

  it('reads optional per-locale notes, drops bad entries, cuts long ones', () => {
    const r = parseLatest({
      ...LIVE,
      notes: {
        en: ' In-app update. ',
        de: 'In-App-Update.',
        'x y': 'bad',
        fr: 3,
        ru: '',
        long: 'x',
      },
    })!;
    expect(r.notes).toEqual({ en: 'In-app update.', de: 'In-App-Update.' });
    expect(notesFor(r, 'de')).toBe('In-App-Update.');
    expect(notesFor(r, 'zh')).toBe('In-app update.');
    const long = parseLatest({ ...LIVE, notes: { en: 'a'.repeat(1000) } })!;
    expect(long.notes.en!.length).toBe(MAX_NOTE_CHARS);
    expect(notesFor(parseLatest(LIVE)!, 'en')).toBeNull();
    expect(parseLatest({ ...LIVE, notes: ['x'] })!.notes).toEqual({});
  });

  it.each([
    ['not an object', 'x'],
    ['array', [LIVE]],
    ['null', null],
    ['bad version', { ...LIVE, version: 'v0.3' }],
    ['versionCode 0', { ...LIVE, versionCode: 0 }],
    ['versionCode float', { ...LIVE, versionCode: 3.5 }],
    ['versionCode string', { ...LIVE, versionCode: '4' }],
    ['size 0', { ...LIVE, size: 0 }],
    ['size huge', { ...LIVE, size: 200 * 1024 * 1024 }],
    ['sha256 short', { ...LIVE, sha256: 'abc' }],
    ['sha256 missing', { ...LIVE, sha256: undefined }],
    ['url elsewhere', { ...LIVE, url: 'https://evil.example/download/ghostbee.apk' }],
    ['url query', { ...LIVE, url: `${LIVE.url}?a` }],
    ['cert not a sha256', { ...LIVE, certSha256: 'A3:32' }],
    ['cert number', { ...LIVE, certSha256: 5 }],
  ])('refuses %s', (_n, body) => expect(parseLatest(body)).toBeNull());

  it('normalises a lower-case sha256', () => {
    expect(parseLatest({ ...LIVE, sha256: SHA.toUpperCase() })!.sha256).toBe(SHA);
  });
});

describe('certificate consistency (not the trust anchor)', () => {
  it('compares both forms; a missing cert in latest.json is fine', () => {
    expect(normalizeCert(CERT.replace(/:/g, '').toLowerCase())).toBe(CERT);
    expect(normalizeCert('nope')).toBeNull();
    const r = parseLatest(LIVE)!;
    expect(certConsistent(r, CERT.replace(/:/g, ''))).toBe(true);
    expect(certConsistent({ ...r, certSha256: CERT.replace('A3', 'B3') }, CERT)).toBe(false);
    expect(certConsistent({ ...r, certSha256: null }, CERT)).toBe(true);
  });

  it('the live certificate is the one the app shows', () => {
    expect(SIGNING_CERT_SHA256).toBe(CERT);
  });
});

describe('checkForUpdate', () => {
  const base = { installedCode: 3, prefs: prefs(), now: NOW, pinnedCert: CERT };

  it('one plain GET: no query, no custom header, no cookies, no cache', async () => {
    const f = respond(LIVE);
    await checkForUpdate({ ...base, fetch: f });
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(LATEST_URL);
    expect(init.method).toBe('GET');
    expect(init.headers).toBeUndefined();
    expect(init.body).toBeUndefined();
    expect(init.credentials).toBe('omit');
    expect(init.cache).toBe('no-store');
    expect(Object.keys(init).sort()).toEqual(['cache', 'credentials', 'method', 'signal']);
  });

  it('offers a higher versionCode and records the check', async () => {
    const r = await checkForUpdate({ ...base, fetch: respond(LIVE) });
    expect(r.outcome.kind).toBe('available');
    expect(r.prefs.lastCheckAt).toBe(NOW);
  });

  it('same or lower versionCode is current (no downgrade offered)', async () => {
    for (const installedCode of [4, 5]) {
      const r = await checkForUpdate({ ...base, installedCode, fetch: respond(LIVE) });
      expect(r.outcome.kind).toBe('current');
    }
  });

  it('compares versionCode, not the version string', async () => {
    const r = await checkForUpdate({
      ...base,
      installedCode: 3,
      fetch: respond({ ...LIVE, version: '0.2.9', versionCode: 4 }),
    });
    expect(r.outcome.kind).toBe('available');
  });

  it('a snoozed version stays quiet automatically, but shows when checked by hand', async () => {
    const p = snooze(prefs(), 4, NOW - DAY);
    const auto = await checkForUpdate({ ...base, prefs: p, fetch: respond(LIVE) });
    expect(auto.outcome.kind).toBe('snoozed');
    const manual = await checkForUpdate({ ...base, prefs: p, manual: true, fetch: respond(LIVE) });
    expect(manual.outcome.kind).toBe('available');
    const newer = await checkForUpdate({
      ...base,
      prefs: p,
      fetch: respond({ ...LIVE, versionCode: 5 }),
    });
    expect(newer.outcome.kind).toBe('available');
  });

  it('offline: an error that does not count as a check', async () => {
    const f = vi.fn(async () => {
      throw new TypeError('Network request failed');
    });
    const r = await checkForUpdate({ ...base, fetch: f });
    expect(r.outcome).toEqual({ kind: 'error', reason: 'offline' });
    expect(r.prefs.lastCheckAt).toBeNull();
  });

  it('HTTP errors and malformed JSON are errors (counted)', async () => {
    const http = await checkForUpdate({ ...base, fetch: respond('nope', 503) });
    expect(http.outcome).toEqual({ kind: 'error', reason: 'http' });
    expect(http.prefs.lastCheckAt).toBe(NOW);
    for (const body of ['{', '<html>', '[]', JSON.stringify({ ...LIVE, url: 'x' })]) {
      const r = await checkForUpdate({ ...base, fetch: respond(body) });
      expect(r.outcome, body).toEqual({ kind: 'error', reason: 'malformed' });
    }
    const big = await checkForUpdate({ ...base, fetch: respond(' '.repeat(40_000)) });
    expect(big.outcome).toEqual({ kind: 'error', reason: 'malformed' });
  });

  it('latest.json naming another certificate is refused before any download', async () => {
    const r = await checkForUpdate({
      ...base,
      fetch: respond({ ...LIVE, certSha256: CERT.replace('A3', 'B3') }),
    });
    expect(r.outcome).toEqual({ kind: 'error', reason: 'cert' });
  });

  it('times out a hanging request (offline)', async () => {
    const f = vi.fn(
      (_u: string, init: RequestInit) =>
        new Promise<Response>((_res, rej) =>
          init.signal?.addEventListener('abort', () => rej(new Error('aborted'))),
        ),
    );
    const r = await checkForUpdate({ ...base, fetch: f, timeoutMs: 10 });
    expect(r.outcome).toEqual({ kind: 'error', reason: 'offline' });
  });

  it('uses the given URL and prefixes (test builds)', async () => {
    const test = 'http://127.0.0.1:8799/download/';
    const f = respond({ ...LIVE, url: `${test}ghostbee-0.3.1.apk` });
    const r = await checkForUpdate({
      ...base,
      fetch: f,
      url: `${test}latest.json`,
      prefixes: [DOWNLOAD_PREFIX, test],
    });
    expect(f.mock.calls[0]![0]).toBe(`${test}latest.json`);
    expect(r.outcome.kind).toBe('available');
    const release = await checkForUpdate({ ...base, fetch: f });
    expect(release.outcome).toEqual({ kind: 'error', reason: 'malformed' });
  });
});
