import { GHOST_API_BASE } from '@ghostbee/shared/ghost';
import { describe, expect, it, vi } from 'vitest';
import { APP_VERSION, CLIENT_ID, GHOST_SITE, resolveApiBase } from '../src/lib/config';
import { codeOf, listDestinations, searchKey, sectionDestinations } from '../src/lib/destinations';
import { errorKey, isBusy, isReauthRequired } from '../src/lib/errors';
import { esimGuideUrl, ghostUrl, legalUrl } from '../src/lib/links';
import { isPasskeyCancel, toAssertion, toAttestation, toB64url } from '../src/lib/passkey-json';
import { CLEAR_AFTER_MS, createSensitiveClipboard } from '../src/lib/sensitive-clipboard';

describe('API base', () => {
  it('defaults to ghostbee.io/api/v1', () => {
    expect(resolveApiBase(undefined, false)).toBe(GHOST_API_BASE);
    expect(GHOST_API_BASE).toBe('https://ghostbee.io/api/v1');
    expect(resolveApiBase('https://ghostbee.io/api', false)).toBe(GHOST_API_BASE);
    expect(resolveApiBase('https://ghostbee.io/api/v1/', false)).toBe(GHOST_API_BASE);
  });

  it('identifies as ghostbee-android/<version> (the ghost Worker allowlist shape)', () => {
    expect(CLIENT_ID).toBe(`ghostbee-android/${APP_VERSION}`);
    expect(CLIENT_ID).toMatch(/^ghostbee-android\/\d{1,3}\.\d{1,3}\.\d{1,3}$/);
    expect(GHOST_SITE).toBe('https://ghostbee.io');
  });

  it('allows http only in dev, only to the emulator / localhost', () => {
    expect(resolveApiBase('http://10.0.2.2:8795/api', true)).toBe('http://10.0.2.2:8795/api/v1');
    expect(() => resolveApiBase('http://10.0.2.2:8795/api', false)).toThrow();
    expect(() => resolveApiBase('http://192.168.1.5:8795/api', true)).toThrow();
    expect(() => resolveApiBase('ftp://x', true)).toThrow();
    expect(() => resolveApiBase('https://u:p@ghostbee.io/api', false)).toThrow();
  });
});

describe('links', () => {
  it('respects the ghost site locale paths', () => {
    expect(esimGuideUrl('en')).toBe('https://ghostbee.io/guide/esim');
    expect(esimGuideUrl('de')).toBe('https://ghostbee.io/de/guide/esim');
    expect(ghostUrl('ar', '/')).toBe('https://ghostbee.io/ar');
    expect(legalUrl('en', 'terms')).toBe('https://roambee.io/legal/terms');
    expect(legalUrl('fr', 'refund')).toBe('https://roambee.io/fr/legal/refund');
  });
});

describe('destinations', () => {
  const plan = (eur: number) => ({
    id: crypto.randomUUID(),
    kind: 'data' as const,
    dataMb: 1024,
    days: 7,
    prices: { EUR: eur, USD: eur },
  });
  const all = [
    {
      id: 'c:tr',
      name: 'Türkiye',
      kind: 'country' as const,
      plans: [plan(890), plan(490)],
      nonstop: null,
    },
    { id: 'c:de', name: 'Germany', kind: 'country' as const, plans: [plan(390)], nonstop: null },
    { id: 'r:eu', name: 'Europe', kind: 'region' as const, plans: [plan(990)], nonstop: null },
  ];
  const label = (d: { name: string }) => d.name;

  it('finds English names and common alternates (catalog aliases)', () => {
    const q = (query: string) =>
      listDestinations(all, { query, kind: 'all', label: () => 'x' }).map((x) => x.d.id);
    expect(q('turkey')).toEqual(['c:tr']);
    expect(q('schengen')).toEqual(['r:eu']);
    expect(q('zzz')).toEqual([]);
  });

  it('searches accent-insensitively, filters by kind and sorts regions first', () => {
    expect(searchKey('Türkiye')).toBe('turkiye');
    expect(listDestinations(all, { query: 'turk', kind: 'all', label }).map((x) => x.d.id)).toEqual(
      ['c:tr'],
    );
    expect(listDestinations(all, { query: '', kind: 'all', label }).map((x) => x.d.id)).toEqual([
      'r:eu',
      'c:de',
      'c:tr',
    ]);
    expect(listDestinations(all, { query: '', kind: 'region', label }).map((x) => x.d.id)).toEqual([
      'r:eu',
    ]);
    expect(listDestinations(all, { query: 'de', kind: 'country', label })[0]?.fromCents).toBe(390);
    expect(
      listDestinations(all, { query: '', kind: 'all', label }).find((x) => x.d.id === 'c:tr')
        ?.fromCents,
    ).toBe(490);
    expect(codeOf('r:eu')).toBe('eu');
  });

  it('orders the Plans tab: Global, regions, (Nonstop), countries', () => {
    const more = [
      ...all,
      { id: 'r:glb', name: 'Global', kind: 'region' as const, plans: [plan(990)] },
      { id: 'r:as', name: 'Asia', kind: 'region' as const, plans: [plan(690)] },
      {
        id: 'c:es',
        name: 'Spain',
        kind: 'country' as const,
        plans: [],
        nonstop: {
          kind: 'daily',
          dailyMb: 2048,
          throttleKbps: 1000,
          minDays: 1,
          maxDays: 7,
          fairUse: '',
          plans: [
            {
              id: 'x',
              kind: 'daily',
              days: 1,
              dailyMb: 2048,
              throttleKbps: 1000,
              dataMb: 2048,
              prices: { EUR: 290, USD: 290 },
              perDayPrices: { EUR: 290, USD: 290 },
            },
          ],
        },
      },
    ] as unknown as Parameters<typeof sectionDestinations>[0];
    const s = sectionDestinations(more, label);
    expect(s.global.map((x) => x.d.id)).toEqual(['r:glb']);
    expect(s.regions.map((x) => x.d.id)).toEqual(['r:as', 'r:eu']);
    expect(s.countries.map((x) => x.d.id)).toEqual(['c:de', 'c:es', 'c:tr']);
    // Without `featured`: every destination that sells Nonstop; a Nonstop-only one is priced
    // from its shortest length.
    expect(s.nonstop.map((x) => x.d.id)).toEqual(['c:es']);
    expect(s.nonstop[0]?.fromCents).toBe(290);
    // The API's `featured` order wins for regions; countries still sort by the localised name.
    const f = sectionDestinations(more, label, {
      groups: [
        { key: 'global', destinationIds: ['r:glb'] },
        { key: 'regions', destinationIds: ['r:eu', 'r:as'] },
        // c:tr sells no Nonstop: dropped even if listed.
        { key: 'nonstop', destinationIds: ['c:es', 'c:tr'] },
        { key: 'countries', destinationIds: ['c:tr', 'c:de'] },
      ],
    });
    expect(f.regions.map((x) => x.d.id)).toEqual(['r:eu', 'r:as']);
    expect(f.nonstop.map((x) => x.d.id)).toEqual(['c:es']);
    expect(f.countries.map((x) => x.d.id)).toEqual(['c:de', 'c:tr']);
  });
});

describe('errors', () => {
  it('maps API errors to calm keys', () => {
    expect(errorKey({ status: 0, code: 'network_error' })).toBe('errors.network');
    expect(errorKey({ status: 429, code: 'whatever' })).toBe('errors.rateLimited');
    expect(errorKey({ status: 422, code: 'captcha_failed' })).toBe('errors.captcha');
    expect(errorKey(new Error('x'))).toBe('errors.generic');
    expect(
      isReauthRequired({
        status: 401,
        code: 'unauthorized',
        details: { reason: 'reauth_required' },
      }),
    ).toBe(true);
    expect(isReauthRequired({ status: 401, code: 'unauthorized' })).toBe(false);
    // Ghost-wide cap of unpaid orders: maintenance + reason ghost_busy (not a real maintenance).
    expect(isBusy({ status: 503, code: 'maintenance', details: { reason: 'ghost_busy' } })).toBe(
      true,
    );
    expect(isBusy({ status: 503, code: 'maintenance' })).toBe(false);
    expect(
      isBusy({ status: 409, code: 'conflict', details: { reason: 'too_many_open_orders' } }),
    ).toBe(false);
  });
});

describe('passkey JSON', () => {
  it('turns native answers into strict base64url shapes', () => {
    expect(toB64url('ab+/cd==')).toBe('ab-_cd');
    const att = toAttestation({
      id: 'Y3JlZA==',
      response: {
        clientDataJSON: 'e30=',
        attestationObject: 'o2Nm+/',
        transports: ['internal', 3],
      },
    });
    expect(att).toEqual({
      id: 'Y3JlZA',
      rawId: 'Y3JlZA',
      type: 'public-key',
      response: { clientDataJSON: 'e30', attestationObject: 'o2Nm-_', transports: ['internal'] },
    });
    const as = toAssertion({
      id: 'aWQ',
      rawId: 'aWQ=',
      response: {
        clientDataJSON: 'e30',
        authenticatorData: 'YQ',
        signature: 'c2ln',
        userHandle: 'dQ==',
      },
    });
    expect(as.response.userHandle).toBe('dQ');
    expect(() => toAssertion({ id: 'x', response: {} })).toThrow();
    expect(isPasskeyCancel({ error: 'UserCancelled' })).toBe(true);
    expect(isPasskeyCancel({ message: 'boom' })).toBe(false);
  });
});

describe('sensitive clipboard', () => {
  function setup(results: ('none' | 'cleared' | 'changed' | 'unknown')[]) {
    const timers: (() => void)[] = [];
    const delays: number[] = [];
    const native = {
      copy: vi.fn(async () => true),
      clearIfOurs: vi.fn(async () => results.shift() ?? 'none'),
    };
    const c = createSensitiveClipboard(native, {
      set: (fn, ms) => {
        delays.push(ms);
        timers.push(fn);
        return fn;
      },
      clear: (h) => {
        const i = timers.indexOf(h as never);
        if (i >= 0) timers.splice(i, 1);
      },
    });
    return { c, native, timers, delays };
  }

  it('clears a sensitive copy after 60 s', async () => {
    const { c, native, timers, delays } = setup(['cleared']);
    await c.copy('LPA:1$rsp.example$ABC', true);
    expect(native.copy).toHaveBeenCalledWith('LPA:1$rsp.example$ABC', true);
    expect(delays).toEqual([CLEAR_AFTER_MS]);
    timers.shift()!();
    await Promise.resolve();
    await Promise.resolve();
    expect(native.clearIfOurs).toHaveBeenCalledTimes(1);
    expect(c.pending).toBe(false);
  });

  it('retries on foreground when the clipboard was not readable', async () => {
    const { c, native, timers } = setup(['unknown', 'cleared']);
    await c.copy('LPA:1$x$y', true);
    timers.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.pending).toBe(true);
    await c.onForeground();
    expect(native.clearIfOurs).toHaveBeenCalledTimes(2);
    expect(c.pending).toBe(false);
  });

  it('does not schedule a clear for a plain copy', async () => {
    const { c, delays } = setup([]);
    await c.copy('bc1qexampleaddress', false);
    expect(delays).toEqual([]);
    expect(c.pending).toBe(false);
  });

  it('is a no-op without the native module', async () => {
    expect(await createSensitiveClipboard(null).copy('x', true)).toBe(false);
  });
});
