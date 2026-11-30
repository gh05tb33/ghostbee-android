/**
 * DEMO mode must be unreachable in a release build, even with EXPO_PUBLIC_GHOST_DEMO=1 set.
 *
 * Runs each file that references src/demo through the release steps of Metro's transform worker
 * that matter here (metro-transform-worker, `dev: false`): babel-preset-expo's production env
 * inlining (EXPO_PUBLIC_* → literal), metro-transform-plugins' inlinePlugin (`__DEV__` → false),
 * then constantFoldingPlugin. Metro collects dependencies only after these, so a `require` that
 * is gone here is not in the release bundle. The dev transform keeps it (positive control).
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { metroTransform } from './metro-transform';

const req = createRequire(join(__dirname, 'noop.js'));

const FILES = [
  'src/platform/api.ts',
  'src/platform/passkeys.ts',
  'src/platform/secure.ts',
  'src/App.tsx',
];
const DEMO_REF = /demo\/(fake-api|passkeys|banner)|EXPO_PUBLIC_GHOST_DEMO|DemoFrame \?/;

describe('DEMO mode in a release build', () => {
  it('every file that mentions src/demo is in this test', () => {
    const { readdirSync } = req('node:fs') as typeof import('node:fs');
    const found: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(join(__dirname, '..', d), { withFileTypes: true })) {
        const p = `${d}/${e.name}`;
        if (e.isDirectory()) {
          if (p !== 'src/demo') walk(p);
        } else if (/\.tsx?$/.test(e.name)) {
          const s = readFileSync(join(__dirname, '..', p), 'utf8');
          if (/['"]\.\.?\/(\.\.\/)*demo\//.test(s) || s.includes('EXPO_PUBLIC_GHOST_DEMO'))
            found.push(p);
        }
      }
    };
    walk('src');
    expect(found.sort()).toEqual([...FILES].sort());
  });

  it.each(FILES)('%s: the demo branch is folded away with the flag set', (file) => {
    const code = metroTransform(file, false, { EXPO_PUBLIC_GHOST_DEMO: '1' });
    expect(code).not.toMatch(/require\(["'][^"']*demo\//);
    expect(code).not.toMatch(DEMO_REF);
  });

  it('keeps the demo client in a dev build with the flag (positive control)', () => {
    const code = metroTransform('src/platform/api.ts', true, { EXPO_PUBLIC_GHOST_DEMO: '1' });
    expect(code).toMatch(/require\(["']\.\.\/demo\/fake-api["']\)/);
    // The real client is still the fallback.
    expect(code).toContain('createGhostClient');
  });

  it('release api.ts still builds the real client', () => {
    const code = metroTransform('src/platform/api.ts', false, { EXPO_PUBLIC_GHOST_DEMO: '1' });
    expect(code).toContain('createGhostClient');
    expect(code).toContain('baseUrl: API_BASE');
  });

  it('release secure.ts keeps FLAG_SECURE (no demo exception)', () => {
    const code = metroTransform('src/platform/secure.ts', false, { EXPO_PUBLIC_GHOST_DEMO: '1' });
    expect(code).toMatch(/const on = secureCount > 0;/);
  });

  it('no shipped ghostApp catalog contains the demo strip text (it lives in src/demo)', async () => {
    const { ghostApp } = (await import('@ghostbee/i18n/static/ghostApp')) as {
      ghostApp: Record<string, unknown>;
    };
    expect(Object.keys(ghostApp)).toHaveLength(10);
    for (const [l, cat] of Object.entries(ghostApp)) {
      const json = JSON.stringify(cat);
      expect(json, l).not.toMatch(/DEMO\s*—/);
      expect((cat as Record<string, unknown>).demo, l).toBeUndefined();
    }
  });
});
