/**
 * Live wallpapers (0.2.0): the shared list (live-wallpapers.json), the native sources
 * (modules/ghost-wallpaper, checked as text: no Gradle here), the config plugin
 * (plugins/with-ghost-wallpapers.js: services with BIND_WALLPAPER, no new uses-permission), the
 * JS wrapper with a fake native module, and the ghostApp strings.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import appConfig from '../app.config';
import type { GhostWallpaperNative } from '../modules/ghost-wallpaper/index';
import { APP_VERSION } from '../src/lib/config';
import { APP_LOCALES, createAppI18n } from '../src/lib/i18n-core';
import { STATIC_WALLPAPERS_URL } from '../src/lib/links';
import { createWallpapers, liveNote, stillNote, WALLPAPERS } from '../src/lib/wallpapers';

const APP = join(__dirname, '..');
const req = createRequire(join(__dirname, 'noop.js'));
const SPEC = req('../live-wallpapers.json') as {
  versionCode: number;
  versionName: string;
  package: string;
  styles: { id: string; label: string; class: string; component: string; fps: number }[];
};
// biome-ignore lint/suspicious/noExplicitAny: xml2js-shaped manifest
type X = any;
const plugin = req('../plugins/with-ghost-wallpapers.js') as {
  applyWallpapers: (m: X) => X;
  stringsXml: (l: string) => string;
  wallpaperXml: (s: (typeof SPEC.styles)[number]) => string;
  androidString: (s: string) => string;
  valuesDir: (l: string) => string;
  LOCALES: string[];
  AUTHORITY: string;
  PROVIDER: string;
};
const hardening = req('../plugins/with-ghost-hardening.js') as {
  hardenApplication: (m: X) => X;
  APP_LOCALES: string[];
};

const MODULE = join(APP, 'modules/ghost-wallpaper/android/src/main');
const KT_DIR = join(MODULE, 'java/io/ghostbee/app/wallpaper');
const kt = (f: string) => readFileSync(join(KT_DIR, f), 'utf8');
const allKotlin = readdirSync(KT_DIR)
  .map((f) => kt(f))
  .join('\n');

describe('live-wallpapers.json', () => {
  it('lists the ten styles with their service components', () => {
    expect(SPEC.styles.map((s) => s.id)).toEqual([
      'rain',
      'radar',
      'eye',
      'online',
      'glitch',
      'crt',
      'terminal',
      'wire',
      'hive',
      'stars',
    ]);
    for (const s of SPEC.styles) {
      expect(s.class).toMatch(/^io\.ghostbee\.app\.wallpaper\.[A-Z]\w+Wallpaper$/);
      expect(s.component).toBe(`${SPEC.package}/${s.class}`);
    }
    expect(SPEC.package).toBe('io.ghostbee.app');
    expect(WALLPAPERS.map((w) => w.className)).toEqual(SPEC.styles.map((s) => s.class));
  });

  it('names the first version with live wallpapers (0.2.0, versionCode 2; the app is 0.3.0 / 3)', () => {
    const prev = process.env.GHOST_VERSION_CODE;
    delete process.env.GHOST_VERSION_CODE;
    try {
      const c = appConfig({ config: {} } as never);
      expect(c.version).toBe('0.3.0');
      expect(c.android?.versionCode).toBe(3);
      // ghostbee.io App Kit: live wallpapers need versionCode >= this (they shipped in 0.2.0).
      expect(SPEC.versionName).toBe('0.2.0');
      expect(SPEC.versionCode).toBe(2);
      expect(c.android?.versionCode).toBeGreaterThanOrEqual(SPEC.versionCode);
      expect(APP_VERSION).toBe(c.version);
      expect(c.plugins).toContain('./plugins/with-ghost-wallpapers');
    } finally {
      if (prev !== undefined) process.env.GHOST_VERSION_CODE = prev;
    }
  });
});

describe('Kotlin sources (modules/ghost-wallpaper)', () => {
  it('has one service per style, each at its fps and never over 30 fps', () => {
    const src = kt('Wallpapers.kt');
    const maxFps: Record<string, number> = {
      rain: 20,
      radar: 20,
      eye: 12,
      online: 12,
      glitch: 20,
      crt: 20,
      terminal: 12,
      wire: 20,
      hive: 15,
      stars: 24,
    };
    for (const s of SPEC.styles) {
      const cls = s.class.split('.').pop()!;
      const m = src.match(
        new RegExp(
          `class ${cls} : GhostWallpaperService\\(\\) \\{\\s*override val frameMs = (\\d+)L`,
        ),
      );
      expect(m, cls).not.toBeNull();
      const fps = 1000 / Number(m![1]);
      expect(fps, cls).toBeLessThanOrEqual(maxFps[s.id]! + 0.5);
      expect(fps, cls).toBeLessThanOrEqual(30);
      expect(s.fps).toBe(maxFps[s.id]);
      expect(src).toContain(`${cls}::class.java.name`);
    }
    expect(kt('GhostWallpaperModule.kt')).toContain('className !in LIVE_WALLPAPER_CLASSES');
  });

  it('stops when hidden, stands still without animations, keeps the clock area calm', () => {
    const svc = kt('GhostWallpaperService.kt');
    expect(svc).toMatch(/override fun onVisibilityChanged[\s\S]*?handler\.removeCallbacks\(tick\)/);
    expect(svc).toMatch(/override fun onSurfaceDestroyed[\s\S]*?handler\.removeCallbacks\(tick\)/);
    expect(svc).toContain('Settings.Global.ANIMATOR_DURATION_SCALE');
    expect(svc).toMatch(/if \(visible && !still\) handler\.postDelayed\(tick, frameMs\)/);
    for (const f of ['CodeRainScene.kt', 'RadarScene.kt', 'EyeScene.kt'])
      expect(kt(f), f).toMatch(/calm\.draw\(canvas\)/);
    // The 0.3.0 scenes: calm top 22 % and bottom 10 % (CalmBands), drawn last.
    for (const f of [
      'GlitchScene.kt',
      'CrtScene.kt',
      'TerminalScene.kt',
      'WireScene.kt',
      'HiveScene.kt',
      'StarfieldScene.kt',
    ]) {
      const src = kt(f);
      expect(src, f).toContain('private val calm = CalmBands()');
      expect(src.trimEnd(), f).toMatch(/calm\.draw\(canvas\)\n {2}\}\n[\s\S]*$/);
    }
    expect(kt('Ghost.kt')).toContain('const val TOP = 0.22f');
    expect(kt('Ghost.kt')).toContain('const val BOTTOM = 0.10f');
  });

  it('stands still in Battery Saver too, followed live', () => {
    const svc = kt('GhostWallpaperService.kt');
    expect(svc).toContain('PowerManager.ACTION_POWER_SAVE_MODE_CHANGED');
    expect(svc).toContain('isPowerSaveMode');
    expect(svc).toMatch(/private fun calmMode\(\): Boolean = reduceMotion\(\) \|\| powerSave\(\)/);
    expect(svc).not.toMatch(/still = reduceMotion\(\)/);
    expect(svc).toMatch(/override fun onDestroy[\s\S]*?unregisterReceiver/);
  });

  it('the 0.3.0 styles need versionCode 3 (App Kit gate), the first four 2', () => {
    for (const s of SPEC.styles) {
      const since = (s as { minVersionCode?: number }).minVersionCode ?? SPEC.versionCode;
      expect(since, s.id).toBe(['rain', 'radar', 'eye', 'online'].includes(s.id) ? 2 : 3);
    }
    expect(WALLPAPERS.find((w) => w.id === 'glitch')?.minVersionCode).toBe(3);
  });

  it('uses no network, no storage outside the app cache, no third-party library', () => {
    expect(allKotlin).not.toMatch(/java\.net\.|okhttp|HttpURLConnection|Socket\b/);
    expect(allKotlin).not.toMatch(/getExternal|Environment\.|MediaStore|permission\.\w+/);
    const imports = [...allKotlin.matchAll(/^import ([\w.]+)/gm)].map((m) => m[1]!);
    for (const i of imports)
      expect(i, i).toMatch(/^(android\.|java\.(io|util)\.|kotlin\.|expo\.modules\.kotlin\.)/);
    expect(
      readFileSync(join(APP, 'modules/ghost-wallpaper/android/build.gradle'), 'utf8'),
    ).not.toMatch(/dependencies/);
  });

  it('bundles only the mark and one thumbnail per style (≤ 400 KB); stills are drawn on the phone', () => {
    const res = join(MODULE, 'res');
    const files = [
      'drawable-nodpi/ghost_wallpaper_mark.png',
      ...SPEC.styles.map((s) => `drawable-nodpi/ghost_wallpaper_thumb_${s.id}.jpg`),
    ];
    let total = 0;
    for (const f of files) total += statSync(join(res, f)).size;
    // The APK must stay under the 25 MiB ghostbee.io download limit (apps/ghost release.mjs).
    expect(total).toBeLessThan(400 * 1024);
    expect(readdirSync(join(res, 'drawable-nodpi')).sort()).toEqual(
      files.map((f) => f.split('/')[1]).sort(),
    );
    expect(existsSync(join(res, 'raw'))).toBe(false);
    expect(existsSync(join(APP, 'assets/wallpapers'))).toBe(false);
    // Stills: the scene itself, at the phone's screen size, for exactly the style ids.
    const provider = kt('GhostWallpaperImageProvider.kt');
    expect(provider).toContain('scene.draw(Canvas(bitmap), scene.stillMs, 0f)');
    expect(provider).toContain('id in STYLE_IDS');
    const wp = kt('Wallpapers.kt');
    const ids = /STYLE_IDS: Set<String> =\s*setOf\(([^)]*)\)/.exec(wp)?.[1] ?? '';
    expect([...ids.matchAll(/"(\w+)"/g)].map((m) => m[1])).toEqual(SPEC.styles.map((s) => s.id));
    for (const s of SPEC.styles) expect(wp).toMatch(new RegExp(`"${s.id}" -> \\w+Scene\\(`));
    // The green-eyed mark is made from the red one (no second image).
    expect(kt('Ghost.kt')).not.toContain('ghost_wallpaper_mark_online');
    expect(kt('EyeScene.kt')).toContain('loadMark(context, online)');
  });

  it('the app previews are the native thumbnails, by resource name', () => {
    const src = readFileSync(join(APP, 'src/ui/wallpaper-previews.ts'), 'utf8');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the source text of a template
    expect(src).toContain('uri: `ghost_wallpaper_thumb_${w.id}`');
    expect(src).not.toMatch(/require\(/);
  });
});

const baseManifest = (): X => ({
  $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
  'uses-permission': [{ $: { 'android:name': 'android.permission.INTERNET' } }],
  application: [
    {
      $: { 'android:name': '.MainApplication' },
      activity: [{ $: { 'android:name': '.MainActivity' } }],
    },
  ],
});

describe('config plugin (with-ghost-wallpapers.js)', () => {
  it('adds the ten services: BIND_WALLPAPER, exported for the system, own process', () => {
    expect(SPEC.styles).toHaveLength(10);
    const m = plugin.applyWallpapers(baseManifest());
    const services = m.application[0].service as X[];
    expect(services.map((s) => s.$['android:name'])).toEqual(SPEC.styles.map((s) => s.class));
    for (const [i, s] of services.entries()) {
      const id = SPEC.styles[i]!.id;
      expect(s.$).toEqual({
        'android:name': SPEC.styles[i]!.class,
        'android:label': `@string/ghost_wallpaper_${id}_label`,
        'android:permission': 'android.permission.BIND_WALLPAPER',
        'android:exported': 'true',
        'android:process': ':wallpaper',
      });
      expect(s['intent-filter'][0].action[0].$['android:name']).toBe(
        'android.service.wallpaper.WallpaperService',
      );
      expect(s['meta-data'][0].$).toEqual({
        'android:name': 'android.service.wallpaper',
        'android:resource': `@xml/ghost_wallpaper_${id}`,
      });
    }
  });

  it('adds a private, grant-only image provider', () => {
    const m = plugin.applyWallpapers(baseManifest());
    const p = (m.application[0].provider as X[]).find(
      (x) => x.$['android:name'] === plugin.PROVIDER,
    );
    expect(p.$).toEqual({
      'android:name': 'io.ghostbee.app.wallpaper.GhostWallpaperImageProvider',
      // biome-ignore lint/suspicious/noTemplateCurlyInString: a manifest placeholder
      'android:authorities': '${applicationId}.wallpaper-images',
      'android:exported': 'false',
      'android:grantUriPermissions': 'true',
    });
    // Same authority as the Kotlin side.
    expect(kt('GhostWallpaperImageProvider.kt')).toContain(
      'const val AUTHORITY_SUFFIX = ".wallpaper-images"',
    );
  });

  it('requests no permission: uses-permission stays INTERNET only, also after the hardening', () => {
    const before = baseManifest();
    const m = hardening.hardenApplication(plugin.applyWallpapers(baseManifest()));
    expect(m['uses-permission']).toEqual(before['uses-permission']);
    expect(JSON.stringify(m)).not.toMatch(/SET_WALLPAPER|uses-permission-sdk/);
    expect(m.application[0].service).toHaveLength(SPEC.styles.length);
  });

  it('is idempotent (prebuild twice)', () => {
    const m = plugin.applyWallpapers(plugin.applyWallpapers(baseManifest()));
    expect(m.application[0].service).toHaveLength(SPEC.styles.length);
    expect(m.application[0].provider).toHaveLength(1);
  });

  it('writes the wallpaper metadata with an existing thumbnail', () => {
    for (const s of SPEC.styles) {
      const xml = plugin.wallpaperXml(s);
      expect(xml).toContain(`android:thumbnail="@drawable/ghost_wallpaper_thumb_${s.id}"`);
      expect(xml).toContain(`android:description="@string/ghost_wallpaper_${s.id}_desc"`);
      expect(xml).toContain('android:author="@string/ghost_wallpaper_author"');
    }
  });

  it('writes label + description strings in the app locales, escaped for aapt2', () => {
    expect([...plugin.LOCALES].sort()).toEqual([...hardening.APP_LOCALES].sort());
    expect(plugin.valuesDir('en')).toBe('values');
    expect(plugin.valuesDir('pt')).toBe('values-pt');
    for (const l of plugin.LOCALES) {
      const xml = plugin.stringsXml(l);
      const i18n = createAppI18n(l as never);
      for (const s of SPEC.styles) {
        expect(xml).toContain(`<string name="ghost_wallpaper_${s.id}_label" formatted="false">`);
        expect(xml).toContain(`<string name="ghost_wallpaper_${s.id}_desc" formatted="false">`);
        const name = i18n.t(`wallpapers.styles.${s.id}.name`, { ns: 'ghostApp' });
        expect(xml, l).toContain(plugin.androidString(`GhostBee: ${name}`));
      }
      // No raw apostrophe, quote or ampersand left for aapt2 to choke on.
      const bodies = [...xml.matchAll(/<string [^>]*>([^<]*)<\/string>/g)].map((m) => m[1]!);
      for (const b of bodies) {
        expect(b.replace(/\\['"\\n@?]/g, ''), `${l}: ${b}`).not.toMatch(/['"]|&(?!amp;|lt;|gt;)/);
      }
      expect(xml.includes('ghost_wallpaper_author')).toBe(l === 'en');
    }
    expect(plugin.androidString(`l'œil "x" & <y> @z`)).toBe(`l\\'œil \\"x\\" &amp; &lt;y&gt; @z`);
    expect(plugin.androidString('@string')).toBe('\\@string');
  });
});

describe('lib/wallpapers.ts with a fake native module', () => {
  const fake = (over: Partial<GhostWallpaperNative> = {}): GhostWallpaperNative => ({
    setLive: vi.fn(async () => 'direct' as const),
    setStill: vi.fn(async () => 'crop' as const),
    currentLive: vi.fn(async () => 'io.ghostbee.app.wallpaper.RadarWallpaper'),
    ...over,
  });

  it('asks for the right service component per style', async () => {
    const n = fake();
    const w = createWallpapers(n);
    for (const s of SPEC.styles) {
      expect(await w.setLive(s.id as never)).toBe('direct');
      expect(n.setLive).toHaveBeenLastCalledWith(s.class);
    }
    expect(await w.setStill('online')).toBe('crop');
    expect(n.setStill).toHaveBeenLastCalledWith('online');
    expect(await w.current()).toBe('radar');
  });

  it('answers "none" / null without the module, on errors and for unknown ids', async () => {
    const none = createWallpapers(null);
    expect(none.available).toBe(false);
    expect(await none.setLive('rain')).toBe('none');
    expect(await none.setStill('rain')).toBe('none');
    expect(await none.current()).toBeNull();
    const broken = createWallpapers(
      fake({
        setLive: vi.fn(async () => Promise.reject(new Error('x'))),
        setStill: vi.fn(async () => Promise.reject(new Error('x'))),
        currentLive: vi.fn(async () => 'com.other.Wallpaper'),
      }),
    );
    expect(await broken.setLive('rain')).toBe('none');
    expect(await broken.setStill('rain')).toBe('none');
    expect(await broken.current()).toBeNull();
    const n = fake();
    expect(await createWallpapers(n).setLive('nope' as never)).toBe('none');
    expect(n.setLive).not.toHaveBeenCalled();
  });

  it('maps results to the hints on screen', () => {
    expect(liveNote('direct')).toBeNull();
    expect(liveNote('chooser')).toBe('chooser');
    expect(liveNote('blocked')).toBe('blocked');
    expect(liveNote('none')).toBe('failed');
    expect(stillNote('crop')).toBeNull();
    expect(stillNote('chooser')).toBe('stillChooser');
    expect(stillNote('blocked')).toBe('blocked');
    expect(stillNote('none')).toBe('stillFailed');
    expect(STATIC_WALLPAPERS_URL).toBe('https://ghostbee.io/wallpapers');
  });
});

describe('ghostApp strings', () => {
  const KEYS = [
    'entry',
    'entryBody',
    'title',
    'lede',
    'setLive',
    'setStill',
    'inUse',
    'more',
    'privacy',
    ...['chooser', 'blocked', 'failed', 'stillChooser', 'stillFailed'],
    ...SPEC.styles.flatMap((s) => [`styles.${s.id}.name`, `styles.${s.id}.desc`]),
  ];
  it.each(APP_LOCALES)('%s has every wallpaper key, {{name}} where it is used', (l) => {
    const i18n = createAppI18n(l);
    for (const k of [...KEYS, 'preview'])
      expect(i18n.exists(`wallpapers.${k}`, { ns: 'ghostApp' }), `${l} ${k}`).toBe(true);
    for (const k of ['chooser', 'failed', 'preview']) {
      const v = i18n.t(`wallpapers.${k}`, { ns: 'ghostApp', name: 'XNAMEX' });
      expect(v, `${l} ${k}`).toContain('XNAMEX');
    }
    // The hints quote the system label, which the plugin builds as "GhostBee: <name>".
    for (const k of ['chooser', 'failed'])
      expect(i18n.t(`wallpapers.${k}`, { ns: 'ghostApp', name: 'X' }), `${l} ${k}`).toContain(
        'GhostBee: X',
      );
  });
});
