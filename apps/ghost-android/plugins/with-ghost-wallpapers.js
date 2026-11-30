/**
 * GhostBee live wallpapers (modules/ghost-wallpaper, live-wallpapers.json). Applied on every
 * `expo prebuild`:
 *
 * - AndroidManifest: one `<service>` per style, in its own `:wallpaper` process (the app's main
 *   process, with the React Native runtime and the session in memory, is not kept alive by the
 *   wallpaper), `android:permission="android.permission.BIND_WALLPAPER"` (only the system may bind
 *   it: a permission the service REQUIRES of its caller, not one the app requests),
 *   `exported="true"` (the system binds it from another uid) and the WallpaperService intent
 *   filter + `android.service.wallpaper` meta-data. No `<uses-permission>` is added.
 *   And the read-only image provider for "Use as still image" (`exported="false"`, read grants
 *   only, authority `${applicationId}.wallpaper-images`).
 * - res/xml/ghost_wallpaper_<id>.xml: description, author and thumbnail for the system picker.
 * - res/values[-<locale>]/ghost_wallpaper_strings.xml: label ("GhostBee: <name>", the name the
 *   app's hints quote) + description from the ghostApp catalog (`wallpapers.styles.<id>`) in the
 *   app's 10 locales; EN in `values`.
 *
 * Pure parts are exported for test/wallpapers-plugin.test.ts.
 */
const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const SPEC = require('../live-wallpapers.json');

const LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru'];
const PROCESS = ':wallpaper';
const PROVIDER = 'io.ghostbee.app.wallpaper.GhostWallpaperImageProvider';
// biome-ignore lint/suspicious/noTemplateCurlyInString: a manifest placeholder, not JS
const AUTHORITY = '${applicationId}.wallpaper-images';
const WALLPAPER_ACTION = 'android.service.wallpaper.WallpaperService';
const BIND_WALLPAPER = 'android.permission.BIND_WALLPAPER';

const xmlName = (id) => `ghost_wallpaper_${id}`;
const labelRes = (id) => `ghost_wallpaper_${id}_label`;
const descRes = (id) => `ghost_wallpaper_${id}_desc`;

/** `<service>` entries (xml2js shape) for every style. */
function wallpaperServices() {
  return SPEC.styles.map((s) => ({
    $: {
      'android:name': s.class,
      'android:label': `@string/${labelRes(s.id)}`,
      'android:permission': BIND_WALLPAPER,
      'android:exported': 'true',
      'android:process': PROCESS,
    },
    'intent-filter': [{ action: [{ $: { 'android:name': WALLPAPER_ACTION } }] }],
    'meta-data': [
      {
        $: {
          'android:name': 'android.service.wallpaper',
          'android:resource': `@xml/${xmlName(s.id)}`,
        },
      },
    ],
  }));
}

const imageProvider = () => ({
  $: {
    'android:name': PROVIDER,
    'android:authorities': AUTHORITY,
    'android:exported': 'false',
    'android:grantUriPermissions': 'true',
  },
});

/** Adds (or replaces) the services and the provider. Touches nothing else. */
function applyWallpapers(manifest) {
  const app = manifest.application?.[0];
  if (!app) throw new Error('with-ghost-wallpapers: no <application>');
  const ours = new Set([...SPEC.styles.map((s) => s.class), PROVIDER]);
  app.service = [
    ...(app.service ?? []).filter((s) => !ours.has(s.$?.['android:name'])),
    ...wallpaperServices(),
  ];
  app.provider = [
    ...(app.provider ?? []).filter((p) => !ours.has(p.$?.['android:name'])),
    imageProvider(),
  ];
  return manifest;
}

/** Android string resource escaping (aapt2): \ ' " @ ? at the start, & < >, new lines. */
function androidString(s) {
  let out = String(s)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '\\n');
  if (/^[@?]/.test(out)) out = `\\${out}`;
  return out;
}

function catalog(locale) {
  const file = path.join(__dirname, '../../../packages/i18n/locales', locale, 'ghostApp.json');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** The values-<locale> strings file (EN fills a missing entry). */
function stringsXml(locale, read = catalog) {
  const en = read('en').wallpapers?.styles ?? {};
  const own = read(locale).wallpapers?.styles ?? {};
  const lines = [];
  for (const s of SPEC.styles) {
    const name = own[s.id]?.name ?? en[s.id]?.name;
    const desc = own[s.id]?.desc ?? en[s.id]?.desc;
    if (!name || !desc) throw new Error(`with-ghost-wallpapers: wallpapers.styles.${s.id} missing`);
    lines.push(
      `  <string name="${labelRes(s.id)}" formatted="false">${androidString(`GhostBee: ${name}`)}</string>`,
    );
    lines.push(
      `  <string name="${descRes(s.id)}" formatted="false">${androidString(desc)}</string>`,
    );
  }
  if (locale === 'en')
    lines.push('  <string name="ghost_wallpaper_author" translatable="false">GhostBee</string>');
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- GhostBee live wallpapers (with-ghost-wallpapers.js, from ghostApp.json). -->
<resources>
${lines.join('\n')}
</resources>
`;
}

/** res/xml/ghost_wallpaper_<id>.xml (WallpaperInfo). */
function wallpaperXml(style) {
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- GhostBee live wallpaper "${style.label}" (with-ghost-wallpapers.js). -->
<wallpaper xmlns:android="http://schemas.android.com/apk/res/android"
    android:description="@string/${descRes(style.id)}"
    android:author="@string/ghost_wallpaper_author"
    android:thumbnail="@drawable/ghost_wallpaper_thumb_${style.id}" />
`;
}

const valuesDir = (l) => (l === 'en' ? 'values' : `values-${l}`);

function withManifest(config) {
  return withAndroidManifest(config, (c) => {
    applyWallpapers(c.modResults.manifest);
    return c;
  });
}

function withResources(config) {
  return withDangerousMod(config, [
    'android',
    (c) => {
      const res = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res');
      fs.mkdirSync(path.join(res, 'xml'), { recursive: true });
      for (const s of SPEC.styles)
        fs.writeFileSync(path.join(res, 'xml', `${xmlName(s.id)}.xml`), wallpaperXml(s));
      for (const l of LOCALES) {
        const dir = path.join(res, valuesDir(l));
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'ghost_wallpaper_strings.xml'), stringsXml(l));
      }
      return c;
    },
  ]);
}

module.exports = function withGhostWallpapers(config) {
  config = withManifest(config);
  config = withResources(config);
  return config;
};

module.exports.applyWallpapers = applyWallpapers;
module.exports.wallpaperServices = wallpaperServices;
module.exports.stringsXml = stringsXml;
module.exports.wallpaperXml = wallpaperXml;
module.exports.androidString = androidString;
module.exports.valuesDir = valuesDir;
module.exports.LOCALES = LOCALES;
module.exports.AUTHORITY = AUTHORITY;
module.exports.PROVIDER = PROVIDER;
