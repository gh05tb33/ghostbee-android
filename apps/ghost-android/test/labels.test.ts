/**
 * Owner rule (2026-11-29): short labels (buttons, chips, tabs, segmented controls, badges) never
 * wrap, so never break inside a word ("Countri/es"). Source checks, like apps/mobile's
 * selectable test: no device needed.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_LOCALES } from '../src/lib/i18n-core';

const src = join(__dirname, '../src');
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.tsx$/.test(f) ? [p] : [];
  });
const strip = (s: string) => s.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
const sources = files(src).map((p) => ({
  rel: relative(src, p),
  code: strip(readFileSync(p, 'utf8')),
}));
const kit = sources.find((s) => s.rel === 'ui/kit.tsx')!.code;

/** Body of a function component in kit.tsx (up to the next top-level `function`). */
const fn = (name: string) => {
  const i = kit.search(new RegExp(`function ${name}\\b`));
  expect(i, name).toBeGreaterThan(-1);
  const j = kit.indexOf('\nfunction ', i + 1);
  const k = kit.indexOf('\nexport function ', i + 1);
  const end = Math.min(...[j, k].filter((x) => x > 0), kit.length);
  return kit.slice(i, end);
};

describe('one-line labels', () => {
  it('Label and the button label are one line and shrink at most to 85 %', () => {
    expect(kit).toMatch(/MIN_FONT_SCALE = 0\.85/);
    for (const name of ['Label', 'ButtonLabel']) {
      const body = fn(name);
      expect(body, name).toMatch(/numberOfLines=\{1\}/);
      expect(body, name).toMatch(/adjustsFontSizeToFit/);
      expect(body, name).toMatch(/minimumFontScale=\{MIN_FONT_SCALE\}/);
    }
  });

  it('chips, segments, section heads and tabs render their label with <Label>', () => {
    for (const name of ['Chip', 'Segment', 'SectionHead'])
      expect(fn(name), name).toMatch(/<Label\b/);
    const app = sources.find((s) => s.rel === 'App.tsx')!.code;
    const tab = app.slice(app.indexOf('function TabButton'));
    expect(tab).toMatch(/<Label\b/);
    expect(tab).not.toMatch(/<Txt\b/);
  });

  it('every text inside a control is one line or explicitly wraps between words', () => {
    // Inside <Pressable>…</Pressable> each <Txt>/<Text> needs `numberOfLines` (or is a <Label>),
    // or the `wrap` prop for longer text such as the consent line. Nothing else may wrap.
    const bad: string[] = [];
    let texts = 0;
    for (const { rel, code } of sources) {
      for (const m of code.matchAll(/<Pressable\b[\s\S]*?<\/Pressable>/g)) {
        for (const tag of m[0].matchAll(/<(Txt|Text)\b([^>]*?)>/g)) {
          texts++;
          const attrs = tag[2]!;
          if (!/\bnumberOfLines=/.test(attrs) && !/\bwrap\b/.test(attrs))
            bad.push(`${rel}: <${tag[1]}${attrs.slice(0, 60)}…>`);
        }
      }
    }
    expect(texts).toBeGreaterThan(8);
    expect(bad).toEqual([]);
  });

  it('no checkbox squares as filters: the plan filter is a segmented control', () => {
    const plans = sources.find((s) => s.rel === 'screens/plans.tsx')!.code;
    expect(plans).toMatch(/<Segmented\b[\s\S]*?plans\.filter\.label/);
    expect(plans).not.toMatch(/<Radio\b/);
  });
});

describe('label lengths in every locale', () => {
  const load = (l: string) =>
    JSON.parse(
      readFileSync(join(__dirname, '../../../packages/i18n/locales', l, 'ghostApp.json'), 'utf8'),
    ) as Record<string, unknown>;
  const get = (o: Record<string, unknown>, k: string) =>
    k.split('.').reduce<unknown>((x, p) => (x as Record<string, unknown> | undefined)?.[p], o);

  // Keys used as Button labels (`label={t('…')}` inside <Button …/>).
  const buttonKeys = new Set<string>();
  for (const { code } of sources)
    for (const b of code.matchAll(/<Button\b[\s\S]*?\/>/g))
      for (const k of b[0].matchAll(/\blabel=\{t\('([\w.]+)'/g)) buttonKeys.add(k[1]!);

  /** Characters that still fit one line at 85 % (full-width button in a card / tab / chip). */
  const LIMITS: [string[], number][] = [
    [['nav.plans', 'nav.esims', 'nav.account', 'nav.settings'], 14],
    [['plans.filter.all', 'plans.filter.country', 'plans.filter.region', 'plans.nonstop.soon'], 16],
    [[...buttonKeys], 42],
  ];

  it('finds the button labels', () => {
    expect(buttonKeys.size).toBeGreaterThan(30);
    expect(buttonKeys.has('checkout.create')).toBe(true);
  });

  it.each(APP_LOCALES)('%s: tabs, segments and buttons stay short', (l) => {
    const cat = load(l);
    for (const [keys, max] of LIMITS)
      for (const k of keys) {
        const v = get(cat, k);
        if (typeof v !== 'string') continue;
        expect(v.length, `${l} ${k}: "${v}"`).toBeLessThanOrEqual(max);
        expect(v, `${l} ${k}`).not.toMatch(/\n/);
      }
  });
});
