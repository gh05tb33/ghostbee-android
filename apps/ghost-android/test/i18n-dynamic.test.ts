/**
 * i18n of the app beyond the literal t('…') keys (test/i18n.test.ts): the template keys built from
 * contract enums (`state.${state}`, `esimState.${state}`, `autoExtend.paused.${p}` …) exist in all
 * 10 locales, every locale has the plural forms its language needs, and translations keep the
 * same {{placeholders}} as EN.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  GhostAutoExtendPause,
  GhostAutoRenewMode,
  GhostAutoRenewPause,
  GhostCreditEntry,
  GhostCreditResponse,
  GhostEsimState,
  GhostOrderState,
  GhostSignInMethod,
} from '@ghostbee/shared/ghost';
import { describe, expect, it } from 'vitest';
import { autoExtendView } from '../src/lib/auto-extend';
import type { HandleIssue } from '../src/lib/handle';
import { APP_LOCALES, createAppI18n } from '../src/lib/i18n-core';
import { ORDER_VIEWS, orderView } from '../src/lib/order-view';

const LOCALES_DIR = join(__dirname, '../../../packages/i18n/locales');
type Tree = Record<string, unknown>;
const load = (l: string) =>
  JSON.parse(readFileSync(join(LOCALES_DIR, l, 'ghostApp.json'), 'utf8')) as Tree;
const CATALOGS = Object.fromEntries(APP_LOCALES.map((l) => [l, load(l)])) as Record<string, Tree>;
const at = (o: Tree, key: string): unknown =>
  key.split('.').reduce<unknown>((x, p) => (x as Tree | undefined)?.[p], o);

const HANDLE_ISSUES: HandleIssue[] = ['short', 'long', 'chars', 'reserved'];
const TABS = ['plans', 'esims', 'account', 'settings'];
const refundStatus = GhostCreditResponse.shape.refundRequest.unwrap().shape.status.options;

/** Every template key the app builds from a value (see the `t(\`…${x}\`)` call sites). */
const DYNAMIC: Record<string, string[]> = {
  'order state label/body (lib/order-view.ts)': [
    ...GhostOrderState.options.flatMap((s) => [`state.${s}.label`, `state.${s}.body`]),
    'state.credited.label',
    'state.credited.body',
  ],
  'eSIM state (screens/orders.tsx)': GhostEsimState.options.flatMap((s) => [
    `esimState.${s}`,
    `esimState.body.${s}`,
  ]),
  'auto-extend pause (lib/auto-extend.ts)': GhostAutoExtendPause.options.map(
    (p) => `autoExtend.paused.${p}`,
  ),
  'credit history kind (screens/credit.tsx)': GhostCreditEntry.shape.kind.options.map(
    (k) => `credit.kind.${k}`,
  ),
  'refund request status (screens/credit.tsx)': refundStatus.map(
    (s) => `credit.refund.status.${s}`,
  ),
  'sign-in method (screens/account.tsx)': GhostSignInMethod.options.map(
    (m) => `account.sessions.method.${m}`,
  ),
  'handle issues (screens/onboarding.tsx)': HANDLE_ISSUES.map((i) => `handle.issues.${i}`),
  'tabs (App.tsx)': TABS.map((k) => `nav.${k}`),
  'auto-renew mode and pause (lib/auto-renew.ts, screens/orders.tsx)': [
    ...GhostAutoRenewMode.options.map((m) => `autoRenew.mode.${m}`),
    ...GhostAutoRenewPause.options.map((p) => `autoRenew.paused.${p}`),
  ],
};

describe('template keys from contract enums', () => {
  it.each(Object.entries(DYNAMIC))('%s: present as a string in all 10 locales', (_name, keys) => {
    for (const l of APP_LOCALES)
      for (const k of keys) {
        const v = at(CATALOGS[l]!, k);
        expect(typeof v === 'string' && v.trim().length > 0, `${l}: ${k}`).toBe(true);
      }
  });

  it('the view helpers only produce keys that exist', () => {
    const i18n = createAppI18n('en');
    for (const s of GhostOrderState.options)
      for (const type of ['esim', 'credit_topup'] as const) {
        const v = orderView(s, type);
        expect(i18n.exists(v.labelKey), v.labelKey).toBe(true);
        expect(i18n.exists(v.bodyKey), v.bodyKey).toBe(true);
      }
    expect(Object.keys(ORDER_VIEWS).sort()).toEqual([...GhostOrderState.options].sort());
    for (const paused of GhostAutoExtendPause.options) {
      const v = autoExtendView(
        {
          on: false,
          days: 7,
          allowedDays: [7],
          priceCents: null,
          paused,
          pausedAt: null,
          lastExtendedAt: null,
          endsAt: null,
        },
        0,
      );
      expect(i18n.exists(v.pauseKey!), v.pauseKey!).toBe(true);
    }
  });

  it('the TABS and HANDLE_ISSUES lists here match the app source', () => {
    const app = readFileSync(join(__dirname, '../src/App.tsx'), 'utf8');
    expect(app).toMatch(/const TABS: Tab\[\] = \['plans', 'esims', 'account', 'settings'\]/);
    const handle = readFileSync(join(__dirname, '../src/lib/handle.ts'), 'utf8');
    expect(handle).toContain("export type HandleIssue = 'short' | 'long' | 'chars' | 'reserved';");
  });

  it('the auto-renew view only produces pause keys that exist', async () => {
    const { autoRenewView, RENEW_MODES } = await import('../src/lib/auto-renew');
    expect([...RENEW_MODES].sort()).toEqual([...GhostAutoRenewMode.options].sort());
    const i18n = createAppI18n('en');
    for (const paused of GhostAutoRenewPause.options) {
      const v = autoRenewView(
        {
          on: false,
          mode: 'either',
          priceCents: 1290,
          paused,
          pausedAt: null,
          lastRenewedAt: null,
          nextCheck: null,
          renewals: { count: 3, max: 3, windowDays: 30 },
        },
        0,
      );
      expect(i18n.exists(v.pauseKey!), v.pauseKey!).toBe(true);
    }
  });
});

/* ------------------------------------------------------------------ plurals + placeholders */

const PLURAL = /^(.*)_(zero|one|two|few|many|other)$/;

function leaves(o: unknown, p = '', out: Record<string, string> = {}) {
  if (Array.isArray(o)) {
    for (const [i, x] of o.entries()) leaves(x, `${p}[${i}]`, out);
  } else if (o && typeof o === 'object')
    for (const [k, v] of Object.entries(o)) leaves(v, p ? `${p}.${k}` : k, out);
  else out[p] = String(o);
  return out;
}
const vars = (s: string) =>
  [...new Set([...s.matchAll(/\{\{\s*([\w.]+)\s*(?:,[^}]*)?\}\}/g)].map((m) => m[1]!))].sort();

describe('plural forms and placeholders', () => {
  const enLeaves = leaves(CATALOGS.en);
  const pluralBases = [
    ...new Set(Object.keys(enLeaves).flatMap((k) => (PLURAL.test(k) ? [PLURAL.exec(k)![1]!] : []))),
  ];

  it('EN has plural keys (units.days, sessions, plans.count …)', () => {
    expect(pluralBases.length).toBeGreaterThanOrEqual(3);
    expect(pluralBases).toContain('units.days');
  });

  it.each(APP_LOCALES)('%s: every plural key has each category the language needs', (l) => {
    const cats = new Intl.PluralRules(l).resolvedOptions().pluralCategories;
    const ls = leaves(CATALOGS[l]);
    for (const base of pluralBases)
      for (const c of cats) expect(ls[`${base}_${c}`], `${l}: ${base}_${c}`).toBeTypeOf('string');
  });

  it.each(APP_LOCALES)('%s: plurals resolve for 0…120 without falling back to the key', (l) => {
    const i18n = createAppI18n(l);
    for (const base of pluralBases)
      for (let n = 0; n <= 120; n++) {
        const s = i18n.t(base, { count: n, value: 'x', amount: 'x', date: 'x' });
        expect(s, `${l} ${base} ${n}`).not.toBe(base);
        expect(s).not.toMatch(/\{\{/);
      }
  });

  it.each(APP_LOCALES)('%s: the "other" form shows the number', (l) => {
    const ls = leaves(CATALOGS[l]);
    for (const base of pluralBases)
      expect(ls[`${base}_other`], `${l}: ${base}`).toMatch(/\{\{\s*count/);
  });

  it.each(APP_LOCALES.filter((l) => l !== 'en'))(
    '%s: same {{placeholders}} as EN on every key',
    (l) => {
      const enVars = new Map<string, string[]>();
      for (const [k, v] of Object.entries(enLeaves)) {
        const base = k.replace(PLURAL, '$1');
        enVars.set(base, [...new Set([...(enVars.get(base) ?? []), ...vars(v)])].sort());
      }
      for (const [k, v] of Object.entries(leaves(CATALOGS[l]))) {
        const base = k.replace(PLURAL, '$1');
        const want = enVars.get(base);
        if (!want) continue;
        const got = vars(v);
        // A plural form may spell the number out (ar "يومان" for two): {{count}} is optional.
        expect(
          got.filter((x) => !want.includes(x)),
          `${l}: ${k} has unknown placeholders`,
        ).toEqual([]);
        expect(
          want.filter((x) => x !== 'count' && !got.includes(x)),
          `${l}: ${k} drops placeholders`,
        ).toEqual([]);
      }
    },
  );

  it.each(APP_LOCALES)(
    '%s: no empty strings and no untranslated EN sentence in a non-EN catalog',
    (l) => {
      const ls = leaves(CATALOGS[l]);
      for (const [k, v] of Object.entries(ls))
        expect(v.trim().length, `${l}: ${k}`).toBeGreaterThan(0);
      if (l === 'en') return;
      // Long EN sentences left as is (short ones like "eSIM", "OK", brand names may stay).
      const same = Object.entries(ls).filter(
        ([k, v]) => v === enLeaves[k] && v.split(' ').length >= 6 && !/^https?:/.test(v),
      );
      expect(
        same.map(([k]) => k),
        l,
      ).toEqual([]);
    },
  );
});
