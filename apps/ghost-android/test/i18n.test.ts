import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NAMESPACE_LOCALES } from '@ghostbee/i18n/registry';
import { describe, expect, it } from 'vitest';
import { APP_LOCALES, createAppI18n, dirOf, pickLocale } from '../src/lib/i18n-core';

const LOCALES_DIR = join(__dirname, '../../../packages/i18n/locales');
const load = (l: string) =>
  JSON.parse(readFileSync(join(LOCALES_DIR, l, 'ghostApp.json'), 'utf8')) as Record<
    string,
    unknown
  >;
const PLURAL = /_(zero|one|two|few|many|other)$/;

/** Leaf keys (plural suffixes folded) and array lengths. */
function shape(o: unknown, p = '', out = new Map<string, number | 'leaf'>()) {
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    const key = p ? `${p}.${k}` : k;
    if (Array.isArray(v)) out.set(key, v.length);
    else if (v && typeof v === 'object') shape(v, key, out);
    else out.set(key.replace(PLURAL, ''), 'leaf');
  }
  return out;
}

const en = load('en');
const enShape = shape(en);

describe('ghostApp namespace', () => {
  it('is published for exactly the 10 Ghost locales', () => {
    expect([...APP_LOCALES]).toEqual([...NAMESPACE_LOCALES.ghostApp]);
    expect([...APP_LOCALES].sort()).toEqual([
      'ar',
      'bn',
      'de',
      'en',
      'es',
      'fr',
      'hi',
      'pt',
      'ru',
      'zh',
    ]);
    const onDisk = readdirSync(LOCALES_DIR).filter((l) => {
      try {
        load(l);
        return true;
      } catch {
        return false;
      }
    });
    expect(onDisk.sort()).toEqual([...APP_LOCALES].sort());
  });

  it.each(APP_LOCALES.filter((l) => l !== 'en'))('%s has every EN key and list', (l) => {
    const s = shape(load(l));
    for (const [k, v] of enShape) expect(s.get(k), `${l}: ${k}`).toBe(v);
    for (const k of s.keys()) expect(enShape.has(k), `${l}: extra ${k}`).toBe(true);
  });

  it('has every key the app code uses (literal t() keys)', () => {
    const src = join(__dirname, '../src');
    const files: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name));
        else if (/\.tsx?$/.test(e.name)) files.push(join(d, e.name));
      }
    };
    walk(src);
    const used = new Set<string>();
    for (const f of files)
      for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*'([a-zA-Z][\w.]+)'/g))
        used.add(m[1]!);
    expect(used.size).toBeGreaterThan(100);
    const i18n = createAppI18n('en');
    for (const k of used) expect(i18n.exists(k) || i18n.exists(k, { count: 2 }), k).toBe(true);
  });

  it('resolves plurals per locale and RTL from the registry', () => {
    const ar = createAppI18n('ar');
    expect(ar.t('units.days', { count: 2 })).toBe('يومان');
    expect(createAppI18n('ru').t('units.days', { count: 5 })).toBe('5 дней');
    expect(createAppI18n('de').t('plans.count', { count: 1 })).toBe('1 Land oder Region');
    expect(dirOf('ar')).toBe('rtl');
    expect(APP_LOCALES.filter((l) => dirOf(l) === 'rtl')).toEqual(['ar']);
  });

  it('picks the device language or falls back to EN', () => {
    expect(pickLocale(['pt-BR'])).toBe('pt');
    expect(pickLocale(['zh-Hans-CN'])).toBe('zh');
    expect(pickLocale(['sr-RS', 'de_AT'])).toBe('de');
    expect(pickLocale(['ja-JP'])).toBe('en');
    expect(pickLocale([])).toBe('en');
  });

  it('never promises the eSIM shows up as "GhostBee eSIM" (the supplier names the profile)', () => {
    const OLD = /GhostBee eSIM|eSIM GhostBee|eSIM de GhostBee|eSIM من GhostBee/;
    for (const l of APP_LOCALES) {
      const steps = (load(l).esim as { howto: { steps: string[] } }).howto.steps;
      expect(steps.join(' '), l).not.toMatch(OLD);
    }
    const en = (load('en').esim as { howto: { steps: string[] } }).howto.steps;
    expect(en[3]).toMatch(/the eSIM you just added/);
  });

  it('says "Ghost data", not "travel data" (EN source)', () => {
    for (const ns of ['ghostApp']) {
      const txt = readFileSync(join(LOCALES_DIR, 'en', `${ns}.json`), 'utf8');
      expect(txt, ns).not.toMatch(/\btravel/i);
    }
  });

  it('puts consent and the loss of the 14-day right in the ticked checkout line (CCR reg. 36/37)', () => {
    for (const l of APP_LOCALES) {
      const line = (load(l).checkout as { agreeShort: string }).agreeShort;
      expect(line, l).toMatch(/14/);
      expect(line, l).toMatch(/eSIM|installation/i);
    }
    expect((load('en').checkout as { agreeShort: string }).agreeShort).toBe(
      'I agree to the Terms and Refund policy. Deliver my eSIM now: I lose my 14-day right to cancel once it is installed.',
    );
  });
});
