/**
 * The release steps of Metro's transform worker that matter for build-time flags
 * (metro-transform-worker, `dev: false`): babel-preset-expo's production env inlining
 * (EXPO_PUBLIC_* → literal, unset → undefined), metro-transform-plugins' inlinePlugin (`__DEV__` →
 * false), then constantFoldingPlugin. Metro collects dependencies only after these, so code that
 * is gone here is not in the release bundle. Used by demo-release and update-release tests.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const req = createRequire(join(__dirname, 'noop.js'));

interface BabelResult {
  code?: string | null;
  ast?: unknown;
}
interface Babel {
  transformSync(code: string, opts: Record<string, unknown>): BabelResult | null;
  transformFromAstSync(
    ast: unknown,
    code: string,
    opts: Record<string, unknown>,
  ): BabelResult | null;
}
const babel = req('@babel/core') as Babel;
const metro = req('metro-transform-plugins') as {
  inlinePlugin: unknown;
  constantFoldingPlugin: unknown;
};
const presetTs = req.resolve('@babel/preset-typescript');

/** babel-preset-expo's production behaviour: `process.env.EXPO_PUBLIC_X` → its value. */
const inlineEnv =
  (env: Record<string, string | undefined>) =>
  ({ types: t }: { types: Record<string, (...a: unknown[]) => unknown> }) => ({
    visitor: {
      MemberExpression(path: {
        node: { object: unknown; property: { name?: string } };
        replaceWith: (n: unknown) => void;
      }) {
        const o = path.node.object as {
          type?: string;
          object?: { name?: string };
          property?: { name?: string };
        };
        if (o?.type !== 'MemberExpression' || o.object?.name !== 'process') return;
        if (o.property?.name !== 'env') return;
        const key = path.node.property.name;
        if (key?.startsWith('EXPO_PUBLIC_')) path.replaceWith(t.valueToNode!(env[key]));
      },
    },
  });

export function metroTransform(
  file: string,
  dev: boolean,
  env: Record<string, string | undefined>,
) {
  const src = readFileSync(join(__dirname, '..', file), 'utf8');
  const first = babel.transformSync(src, {
    filename: file,
    babelrc: false,
    configFile: false,
    ast: true,
    code: false,
    presets: [[presetTs, { isTSX: file.endsWith('.tsx'), allExtensions: true }]],
    plugins: [
      inlineEnv(env),
      [metro.inlinePlugin, { dev, inlinePlatform: true, isWrapped: false, platform: 'android' }],
    ],
  });
  const out = dev
    ? babel.transformFromAstSync(first!.ast, src, {
        babelrc: false,
        configFile: false,
        code: true,
        comments: false,
      })
    : babel.transformFromAstSync(first!.ast, src, {
        babelrc: false,
        configFile: false,
        code: true,
        comments: false,
        plugins: [metro.constantFoldingPlugin],
      });
  return out!.code!;
}
