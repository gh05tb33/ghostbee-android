/**
 * Native hardening of GhostBee (ADR 0135: no GMS, two permissions, nothing leaves the phone
 * except API calls and the update check). Applied on every `expo prebuild`:
 *
 * - AndroidManifest:
 *   - `android:allowBackup="false"`, no full-backup content, and data-extraction rules that exclude
 *     every domain from cloud backup AND device-to-device transfer (Android 12+ ignores
 *     allowBackup for D2D transfers). The session token must never leave the phone.
 *   - `android:usesCleartextTraffic="false"` and a network security config: no cleartext, system
 *     CAs only (a user-installed CA cannot intercept the API). With `devCleartext` (GHOST_DEV=1,
 *     debug builds only) cleartext is allowed to localhost / 10.0.2.2 for Metro and `wrangler dev`.
 *   - the app has exactly two permissions: INTERNET and REQUEST_INSTALL_PACKAGES ("install
 *     updates": used only when you tap Update in the app, and granted by you in Settings › Install
 *     unknown apps; ADR 0135 amendment 2026-11-30). Every other `<uses-permission>` is removed,
 *     also those merged in later by libraries (`tools:node="remove"`; app.config.ts
 *     BLOCKED_PERMISSIONS lists the known ones).
 *   - release builds drop Expo's generated `exp+<slug>` dev-launcher scheme: the app registers no
 *     deep link at all.
 * - Styles: the app theme is the dark AppCompat theme (system dialogs such as confirmations are
 *   dark too), without expo-system-ui.
 * - gradle.properties: release builds ship arm64-v8a only (every GrapheneOS phone is a 64-bit
 *   Pixel); GHOST_DEV=1 keeps all ABIs for emulators.
 *   - removed what nothing in the app uses: expo-file-system's package-visibility `<queries>`
 *     (VIEW of any MIME type, OPEN_DOCUMENT_TREE: the app opens no files), the EmojiCompat startup initializer
 *     (it looks for a downloadable emoji font provider; the app shows no emoji), and the
 *     expo-updates meta-data (no OTA updates: the app is updated only as a signed APK).
 *   - the main activity has `android:taskAffinity=""` (no task hijacking / StrandHogg).
 * - MainActivity: Back on Android 13–15. With `enableOnBackInvokedCallback` (predictive back) the
 *   system no longer calls onBackPressed, and React Native registers its own OnBackPressedCallback
 *   only from Android 16 (targetSdk 36): Back would close the app from every screen. The same
 *   callback is added for API 33–35, and disabled around invokeDefaultOnBackPressed (no loop).
 * - app/build.gradle: only the app's 10 locales of library resources (`resourceConfigurations`);
 *   release signing (v1–v3) from GHOSTBEE_KEYSTORE_PATH / GHOSTBEE_KEYSTORE_PASSWORD /
 *   GHOSTBEE_KEY_ALIAS (default `ghostbee`) / GHOSTBEE_KEY_PASSWORD; a release build without them
 *   fails unless GHOSTBEE_ALLOW_DEBUG_SIGNING=1 (test builds, signed with the debug key).
 * - gradle.properties: resource shrinking in release, no GIF decoder, no dev-client network
 *   inspector.
 * - Gradle: Google Play Services, Firebase, Play Core / install referrer and the Play Services
 *   bridge of androidx.credentials are excluded from every configuration of every project, so no
 *   such class can end up in the APK (scripts/check-no-gms.mjs verifies the built APK). Credential
 *   Manager then runs on the Android 14+ framework API, which is what GrapheneOS offers to
 *   third-party passkey providers.
 */
const fs = require('node:fs');
const path = require('node:path');
const {
  AndroidConfig,
  withAndroidManifest,
  withAndroidStyles,
  withAppBuildGradle,
  withDangerousMod,
  withMainActivity,
  withGradleProperties,
  withProjectBuildGradle,
} = require('expo/config-plugins');

const RULES = 'ghost_data_extraction_rules';
const BACKUP = 'ghost_backup_rules';
const NETSEC = 'ghost_network_security_config';
const MARK = '// roambee-ghost: no GMS (with-ghost-hardening.js)';

/** Every backup domain, the device-protected (direct boot) storage ones included. */
const DOMAINS = [
  'root',
  'file',
  'database',
  'sharedpref',
  'external',
  'device_root',
  'device_file',
  'device_database',
  'device_sharedpref',
];
const excludeAll = DOMAINS.map((d) => `    <exclude domain="${d}" path="." />`).join('\n');

const extractionRulesXml = `<?xml version="1.0" encoding="utf-8"?>
<!-- GhostBee: nothing is backed up or transferred (with-ghost-hardening.js). -->
<data-extraction-rules>
  <cloud-backup>
${excludeAll}
  </cloud-backup>
  <device-transfer>
${excludeAll}
  </device-transfer>
</data-extraction-rules>
`;

const backupRulesXml = `<?xml version="1.0" encoding="utf-8"?>
<!-- GhostBee: nothing is backed up (Android 11 and lower; with-ghost-hardening.js). -->
<full-backup-content>
${DOMAINS.map((d) => `  <exclude domain="${d}" path="." />`).join('\n')}
</full-backup-content>
`;

const networkSecurityXml = (devCleartext) => `<?xml version="1.0" encoding="utf-8"?>
<!-- GhostBee: TLS only, system CAs only (with-ghost-hardening.js). -->
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>${
    devCleartext
      ? `
  <!-- GHOST_DEV=1 (debug build): Metro and local wrangler dev only. -->
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">localhost</domain>
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">10.0.2.2</domain>
  </domain-config>`
      : ''
  }
</network-security-config>
`;

const gradleExclusions = `
${MARK}
allprojects {
  configurations.configureEach {
    exclude group: 'com.google.android.gms'
    exclude group: 'com.google.firebase'
    exclude group: 'com.google.android.play'
    exclude group: 'com.android.installreferrer'
    exclude group: 'com.google.mlkit'
    exclude group: 'androidx.credentials', module: 'credentials-play-services-auth'
  }
}
`;

/** The only permissions of the app (scripts/check-no-gms.mjs has the same list). */
const ALLOWED_PERMISSIONS = new Set([
  'android.permission.INTERNET',
  'android.permission.REQUEST_INSTALL_PACKAGES',
]);

/** The app's 10 locales (NAMESPACE_LOCALES.ghostApp); library resources in other ones are dropped. */
const APP_LOCALES = ['en', 'zh', 'hi', 'es', 'ar', 'fr', 'bn', 'pt', 'de', 'ru'];

// Library <queries> intents removed from the merged manifest (expo-file-system).
const REMOVED_QUERY_INTENTS = [
  { action: [{ $: { 'android:name': 'android.intent.action.OPEN_DOCUMENT_TREE' } }] },
  {
    action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
    data: [{ $: { 'android:mimeType': '*/*' } }],
  },
];

/**
 * The manifest rules that are not permissions or backup (pure: tested in
 * test/hardening-plugin.test.ts against the AGP manifest merger's keys).
 */
function hardenApplication(manifest) {
  const app = manifest.application?.[0];
  if (!app) throw new Error('with-ghost-hardening: no <application>');
  // expo-updates meta-data: no OTA updates.
  app['meta-data'] = (app['meta-data'] ?? []).filter(
    (m) => !String(m.$?.['android:name'] ?? '').startsWith('expo.modules.updates.'),
  );
  // EmojiCompat initializer (androidx.startup): removed, the other initializers stay.
  const providers = app.provider ?? [];
  let startup = providers.find(
    (pr) => pr.$['android:name'] === 'androidx.startup.InitializationProvider',
  );
  if (!startup) {
    startup = {
      $: {
        'android:name': 'androidx.startup.InitializationProvider',
        // biome-ignore lint/suspicious/noTemplateCurlyInString: a manifest placeholder, not JS
        'android:authorities': '${applicationId}.androidx-startup',
        'tools:node': 'merge',
      },
    };
    providers.push(startup);
  }
  startup['meta-data'] = [
    ...(startup['meta-data'] ?? []).filter(
      (m) => m.$['android:name'] !== 'androidx.emoji2.text.EmojiCompatInitializer',
    ),
    {
      $: { 'android:name': 'androidx.emoji2.text.EmojiCompatInitializer', 'tools:node': 'remove' },
    },
  ];
  app.provider = providers;
  // expo-file-system's <queries> intents: removed (matched by their children).
  const queries = manifest.queries?.[0] ?? {};
  const intents = (queries.intent ?? []).filter((i) => i.$?.['tools:node'] !== 'remove');
  for (const r of REMOVED_QUERY_INTENTS) intents.push({ $: { 'tools:node': 'remove' }, ...r });
  queries.intent = intents;
  manifest.queries = [queries];
  // No task affinity: another app can't put its activity into GhostBee's task.
  for (const a of app.activity ?? [])
    if (a.$['android:name'] === '.MainActivity' || a.$['android:name']?.endsWith('.MainActivity'))
      a.$['android:taskAffinity'] = '';
  return manifest;
}

const BACK_MARK = '// ghostbee: back on API 33-35 (with-ghost-hardening.js)';

/** MainActivity.kt: React Native's back callback, also on Android 13–15 (see the header). */
function patchMainActivity(src) {
  if (src.includes(BACK_MARK)) return src;
  let out = src;
  out = out.replace(
    /^import android\.os\.Bundle$/m,
    'import android.os.Bundle\nimport androidx.activity.OnBackPressedCallback',
  );
  const cls = /class MainActivity : ReactActivity\(\) \{\n/;
  if (!cls.test(out)) throw new Error('with-ghost-hardening: MainActivity class not found');
  out = out.replace(
    cls,
    `class MainActivity : ReactActivity() {
  ${BACK_MARK}
  private val ghostBack = object : OnBackPressedCallback(true) {
    override fun handleOnBackPressed() {
      isEnabled = false
      onBackPressed()
      isEnabled = true
    }
  }

`,
  );
  const sup = /^(\s*)super\.onCreate\(null\)$/m;
  if (!sup.test(out)) throw new Error('with-ghost-hardening: super.onCreate(null) not found');
  out = out.replace(
    sup,
    `$1super.onCreate(null)
$1// React Native adds the same callback itself from Android 16 (targetSdk 36).
$1if (Build.VERSION.SDK_INT in Build.VERSION_CODES.TIRAMISU until 36) {
$1  onBackPressedDispatcher.addCallback(this, ghostBack)
$1}`,
  );
  const inv = /override fun invokeDefaultOnBackPressed\(\) \{\n/;
  if (!inv.test(out)) throw new Error('with-ghost-hardening: invokeDefaultOnBackPressed not found');
  out = out.replace(
    inv,
    `override fun invokeDefaultOnBackPressed() {
      // Not handled in JS (root screen): the system default, without calling ourselves again.
      ghostBack.isEnabled = false
      try {
        ghostInvokeDefaultOnBackPressed()
      } finally {
        ghostBack.isEnabled = true
      }
  }

  private fun ghostInvokeDefaultOnBackPressed() {
`,
  );
  return out;
}

const SIGN_MARK = '// ghostbee: release signing (with-ghost-hardening.js)';

/** app/build.gradle: locale filter and release signing from the environment. */
function patchAppBuildGradle(src) {
  if (src.includes(SIGN_MARK)) return src;
  let out = src;
  const dc = /defaultConfig \{\n/;
  if (!dc.test(out)) throw new Error('with-ghost-hardening: defaultConfig not found');
  out = out.replace(
    dc,
    `defaultConfig {
        // ghostbee: only the app's locales of library resources
        resourceConfigurations += [${APP_LOCALES.map((l) => `"${l}"`).join(', ')}]
`,
  );
  const sc = /signingConfigs \{\n/;
  if (!sc.test(out)) throw new Error('with-ghost-hardening: signingConfigs not found');
  out = out.replace(
    sc,
    `signingConfigs {
        ${SIGN_MARK}
        if (ghostKeystore) {
            release {
                storeFile file(ghostKeystore)
                storePassword System.getenv('GHOSTBEE_KEYSTORE_PASSWORD')
                keyAlias System.getenv('GHOSTBEE_KEY_ALIAS') ?: System.getenv('GHOSTBEE_KEYSTORE_ALIAS') ?: 'ghostbee'
                keyPassword System.getenv('GHOSTBEE_KEY_PASSWORD') ?: System.getenv('GHOSTBEE_KEYSTORE_KEY_PASSWORD') ?: System.getenv('GHOSTBEE_KEYSTORE_PASSWORD')
                enableV1Signing true
                enableV2Signing true
                enableV3Signing true
            }
        }
`,
  );
  // The release BUILD TYPE (not a signing config): its first signingConfig line.
  const rel = /(buildTypes \{[\s\S]*?\n\s+release \{[^}]*?)signingConfig signingConfigs\.debug/;
  if (!rel.test(out)) throw new Error('with-ghost-hardening: release signingConfig not found');
  out = out.replace(
    rel,
    '$1signingConfig ghostKeystore ? signingConfigs.release : signingConfigs.debug',
  );
  const and = /^android \{$/m;
  if (!and.test(out)) throw new Error('with-ghost-hardening: android block not found');
  out = out.replace(
    and,
    `${SIGN_MARK}
def ghostKeystore = System.getenv('GHOSTBEE_KEYSTORE_PATH') ?: null
def ghostAllowDebugSigning = System.getenv('GHOSTBEE_ALLOW_DEBUG_SIGNING') == '1'
gradle.taskGraph.whenReady { graph ->
    def release = graph.allTasks.any { t -> t.project == project && t.name.toLowerCase().contains('release') }
    if (release && !ghostKeystore && !ghostAllowDebugSigning) {
        throw new GradleException('GhostBee release builds need GHOSTBEE_KEYSTORE_PATH, GHOSTBEE_KEYSTORE_PASSWORD, GHOSTBEE_KEY_ALIAS and GHOSTBEE_KEY_PASSWORD (or GHOSTBEE_ALLOW_DEBUG_SIGNING=1 for a test build signed with the debug key).')
    }
    if (release && ghostKeystore && !System.getenv('GHOSTBEE_KEYSTORE_PASSWORD')) {
        throw new GradleException('GHOSTBEE_KEYSTORE_PASSWORD is not set.')
    }
}

android {`,
  );
  return out;
}

/** gradle.properties items (the array of withGradleProperties). */
function patchGradleProperties(items, { devCleartext }) {
  const set = (key, value) => {
    const it = items.find((p) => p.type === 'property' && p.key === key);
    if (it) it.value = value;
    else items.push({ type: 'property', key, value });
  };
  set('reactNativeArchitectures', devCleartext ? 'armeabi-v7a,arm64-v8a,x86,x86_64' : 'arm64-v8a');
  set('android.enableShrinkResourcesInReleaseBuilds', 'true');
  set('expo.gif.enabled', 'false');
  // hero.webp is a static image: Android's own decoder handles it (minSdk 24), but expo.webp
  // stays on until a device check of the welcome screen with it off.
  return items.filter(
    (p) => !(p.type === 'property' && p.key === 'EX_DEV_CLIENT_NETWORK_INSPECTOR'),
  );
}

/**
 * `<uses-permission>` entries (xml2js): INTERNET and REQUEST_INSTALL_PACKAGES are kept (added
 * when missing), every other one becomes a `tools:node="remove"` so a library can't merge it back.
 */
function permissionEntries(perms) {
  const kept = [];
  const removed = new Set();
  for (const p of perms) {
    const name = p.$['android:name'];
    if (ALLOWED_PERMISSIONS.has(name) && p.$['tools:node'] !== 'remove') {
      if (!kept.some((k) => k.$['android:name'] === name)) kept.push(p);
    } else removed.add(name);
  }
  for (const name of ALLOWED_PERMISSIONS)
    if (!kept.some((p) => p.$['android:name'] === name)) kept.push({ $: { 'android:name': name } });
  for (const name of removed)
    if (!ALLOWED_PERMISSIONS.has(name))
      kept.push({ $: { 'android:name': name, 'tools:node': 'remove' } });
  return kept;
}

function withManifest(config, { devCleartext }) {
  return withAndroidManifest(config, (c) => {
    const manifest = c.modResults.manifest;
    manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] ?? 'http://schemas.android.com/tools';

    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(c.modResults);
    app.$['android:allowBackup'] = 'false';
    app.$['android:fullBackupContent'] = `@xml/${BACKUP}`;
    app.$['android:dataExtractionRules'] = `@xml/${RULES}`;
    app.$['android:usesCleartextTraffic'] = devCleartext ? 'true' : 'false';
    app.$['android:networkSecurityConfig'] = `@xml/${NETSEC}`;
    const replace = new Set((app.$['tools:replace'] ?? '').split(',').filter(Boolean));
    for (const a of [
      'android:allowBackup',
      'android:fullBackupContent',
      'android:dataExtractionRules',
      'android:usesCleartextTraffic',
      'android:networkSecurityConfig',
    ])
      replace.add(a);
    app.$['tools:replace'] = [...replace].join(',');

    manifest['uses-permission'] = permissionEntries(manifest['uses-permission'] ?? []);

    hardenApplication(manifest);

    if (!devCleartext) {
      const activity = AndroidConfig.Manifest.getMainActivityOrThrow(c.modResults);
      activity['intent-filter'] = (activity['intent-filter'] ?? []).filter(
        (f) =>
          !(f.data ?? []).some((d) => String(d.$?.['android:scheme'] ?? '').startsWith('exp+')),
      );
    }
    return c;
  });
}

function withDarkTheme(config) {
  return withAndroidStyles(config, (c) => {
    const theme = c.modResults.resources.style?.find((st) => st.$.name === 'AppTheme');
    if (theme) theme.$.parent = 'Theme.AppCompat.NoActionBar';
    return c;
  });
}

function withProps(config, opts) {
  return withGradleProperties(config, (c) => {
    c.modResults = patchGradleProperties(c.modResults, opts);
    return c;
  });
}

function withBack(config) {
  return withMainActivity(config, (c) => {
    if (c.modResults.language !== 'kt') throw new Error('with-ghost-hardening: expected Kotlin');
    c.modResults.contents = patchMainActivity(c.modResults.contents);
    return c;
  });
}

function withAppGradle(config) {
  return withAppBuildGradle(config, (c) => {
    if (c.modResults.language !== 'groovy') {
      throw new Error('with-ghost-hardening: expected a Groovy app/build.gradle');
    }
    c.modResults.contents = patchAppBuildGradle(c.modResults.contents);
    return c;
  });
}

function withResources(config, { devCleartext }) {
  return withDangerousMod(config, [
    'android',
    (c) => {
      const dir = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res/xml');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${RULES}.xml`), extractionRulesXml);
      fs.writeFileSync(path.join(dir, `${BACKUP}.xml`), backupRulesXml);
      fs.writeFileSync(path.join(dir, `${NETSEC}.xml`), networkSecurityXml(devCleartext));
      return c;
    },
  ]);
}

function withNoGms(config) {
  return withProjectBuildGradle(config, (c) => {
    if (c.modResults.language !== 'groovy') {
      throw new Error('with-ghost-hardening: expected a Groovy android/build.gradle');
    }
    if (!c.modResults.contents.includes(MARK)) c.modResults.contents += gradleExclusions;
    return c;
  });
}

module.exports = function withGhostHardening(config, props = {}) {
  const opts = { devCleartext: props.devCleartext === true };
  config = withManifest(config, opts);
  config = withResources(config, opts);
  config = withNoGms(config);
  config = withDarkTheme(config);
  config = withProps(config, opts);
  config = withBack(config);
  config = withAppGradle(config);
  return config;
};

module.exports.networkSecurityXml = networkSecurityXml;
module.exports.hardenApplication = hardenApplication;
module.exports.patchMainActivity = patchMainActivity;
module.exports.patchAppBuildGradle = patchAppBuildGradle;
module.exports.patchGradleProperties = patchGradleProperties;
module.exports.APP_LOCALES = APP_LOCALES;
module.exports.ALLOWED_PERMISSIONS = ALLOWED_PERMISSIONS;
module.exports.permissionEntries = permissionEntries;
module.exports.extractionRulesXml = extractionRulesXml;
