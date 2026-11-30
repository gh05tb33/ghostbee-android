/**
 * Release bundle hygiene (Metro-free): bundles the app's JS graph from index.ts with esbuild the
 * way a release build sees it (`__DEV__` false, the demo flag set), every npm package external,
 * only our own files and the @ghostbee/* workspace packages followed. Then asserts what the
 * release bundle must not contain:
 * - Roambee's full route manifest (api-client routes.gen.ts) or the shared route registry;
 * - the @ghostbee/shared root entry (index.ts pulls in every schema);
 * - the demo folder, and any "DEMO —" string.
 */

import { createRequire } from 'node:module';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const req = createRequire(join(__dirname, 'noop.js'));
const esbuild = req('esbuild') as typeof import('esbuild');
const APP = join(__dirname, '..');
const ROOT = join(APP, '../..');

async function releaseGraph() {
  const r = await esbuild.build({
    entryPoints: [join(APP, 'index.ts')],
    bundle: true,
    write: false,
    metafile: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['react-native', 'module', 'main'],
    conditions: ['react-native'],
    resolveExtensions: ['.android.tsx', '.android.ts', '.tsx', '.ts', '.js', '.json'],
    jsx: 'automatic',
    loader: { '.png': 'empty', '.jpg': 'empty', '.webp': 'empty', '.ttf': 'empty', '.txt': 'text' },
    logLevel: 'silent',
    define: {
      __DEV__: 'false',
      'process.env.EXPO_PUBLIC_GHOST_DEMO': '"1"',
      'process.env.NODE_ENV': '"production"',
    },
    plugins: [
      {
        name: 'externals',
        setup(b) {
          // Follow relative paths and our workspace packages; everything else is a library.
          b.onResolve({ filter: /^[^./]/ }, (a) =>
            a.path.startsWith('@ghostbee/') ? undefined : { path: a.path, external: true },
          );
        },
      },
    ],
  });
  const inputs = Object.keys(r.metafile!.inputs).map((p) =>
    relative(ROOT, join(process.cwd(), p)).replace(/\\/g, '/'),
  );
  const text = r.outputFiles!.map((f) => f.text).join('\n');
  return { inputs, text };
}

describe('release JS graph of the GhostBee app', () => {
  it('bundles, and includes the ghost-only route manifest', async () => {
    const { inputs } = await releaseGraph();
    if (process.env.GRAPH_DUMP)
      console.log(inputs.filter((p) => p.startsWith('packages/')).join('\n'));
    expect(inputs.length).toBeGreaterThan(40);
    expect(inputs).toContain('packages/api-client/src/routes.ghost.gen.ts');
    expect(inputs).toContain('apps/ghost-android/src/App.tsx');
  }, 60_000);

  it("ships neither Roambee's full route manifest nor the shared root or route registry", async () => {
    const { inputs } = await releaseGraph();
    const bad = inputs.filter(
      (p) =>
        p === 'packages/api-client/src/routes.gen.ts' ||
        p === 'packages/api-client/src/lite.ts' ||
        p === 'packages/api-client/src/client.ts' ||
        p === 'packages/shared/src/index.ts' ||
        p.startsWith('packages/shared/src/routes/'),
    );
    expect(bad).toEqual([]);
  }, 60_000);

  it('ships no demo code and no "DEMO —" text', async () => {
    const { inputs, text } = await releaseGraph();
    expect(inputs.filter((p) => p.includes('apps/ghost-android/src/demo/'))).toEqual([]);
    expect(text).not.toMatch(/DEMO\s*—/);
  }, 60_000);
});
