/**
 * The in-app update in a release build, and the native module's rules (source checks of
 * modules/ghost-update; no device needed):
 * - the test-build origin (EXPO_PUBLIC_GHOST_UPDATE_TEST_ORIGIN) folds away in a release bundle;
 * - the pinned certificate, the allowed prefix and the size cap agree between Kotlin, JS and the
 *   site (assetlinks.ts);
 * - the native download/verify/install steps are all there.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
/** The site's assetlinks.json certificates (ghostbee-web, src/worker/assetlinks.ts). */
const ANDROID_CERT_SHA256 = ['A3:32:BF:BD:27:51:0C:7C:16:4E:DF:3F:C1:63:96:FC:F1:56:78:B5:32:8C:D1:BF:90:39:13:05:EC:14:CC:53'];
import { UPDATE_TEST_TAG } from '../scripts/check-no-gms.mjs';
import { SIGNING_CERT_SHA256 } from '../src/lib/config';
import { DOWNLOAD_PREFIX, LATEST_URL, MAX_APK_BYTES } from '../src/lib/update';
import { metroTransform } from './metro-transform';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
/** Kotlin without comments (block comments, and line comments on their own line). */
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
const KT = strip(
  read('modules/ghost-update/android/src/main/java/io/ghostbee/app/update/GhostUpdateModule.kt'),
);
const GRADLE = read('modules/ghost-update/android/build.gradle');
const ORIGIN = 'http://127.0.0.1:8799';

describe('release bundle', () => {
  it('folds the test origin away when the variable is unset', () => {
    const code = metroTransform('src/platform/update.ts', false, {});
    expect(code).not.toContain(UPDATE_TEST_TAG);
    expect(code).not.toContain('EXPO_PUBLIC_GHOST_UPDATE_TEST_ORIGIN');
    expect(code).not.toContain('127.0.0.1');
    expect(code).toMatch(/UPDATE_LATEST_URL = LATEST_URL/);
    expect(code).toMatch(/UPDATE_PREFIXES = \[DOWNLOAD_PREFIX\]/);
  });

  it('keeps it in a test build with the variable (positive control)', () => {
    const code = metroTransform('src/platform/update.ts', false, {
      EXPO_PUBLIC_GHOST_UPDATE_TEST_ORIGIN: ORIGIN,
    });
    expect(code).toContain(UPDATE_TEST_TAG);
    expect(code).toContain(ORIGIN);
    expect(code).toContain('/download/latest.json');
  });

  it('the tag appears only in that one branch of the app source', () => {
    const hits = ['src/platform/update.ts', 'src/state/update.tsx', 'src/lib/update.ts']
      .map((f) => [f, read(f).split(UPDATE_TEST_TAG).length - 1] as const)
      .filter(([, n]) => n > 0);
    expect(hits).toEqual([['src/platform/update.ts', 1]]);
  });
});

describe('native module (GhostUpdateModule.kt)', () => {
  it('pins the release certificate of the app, the site and the About screen', () => {
    const pinned = /const val PINNED_CERT = "([0-9A-F]{64})"/.exec(KT)?.[1];
    const colons = pinned?.match(/.{2}/g)?.join(':');
    expect(colons).toBe(SIGNING_CERT_SHA256);
    expect(colons).toBe(ANDROID_CERT_SHA256[0]);
  });

  it('allows the same prefix and size as the JS check', () => {
    expect(KT).toContain(`const val ALLOWED_PREFIX = "${DOWNLOAD_PREFIX}"`);
    expect(LATEST_URL.startsWith(DOWNLOAD_PREFIX)).toBe(true);
    expect(KT).toContain('const val MAX_BYTES = 64L * 1024 * 1024');
    expect(MAX_APK_BYTES).toBe(64 * 1024 * 1024);
    expect(KT).toContain('const val PACKAGE = "io.ghostbee.app"');
  });

  it('downloads without redirects, cache or the device User-Agent', () => {
    expect(KT).toContain('instanceFollowRedirects = false');
    expect(KT).toContain('useCaches = false');
    expect(KT).toMatch(/setRequestProperty\("User-Agent", userAgent\(installed\)\)/);
    expect(KT).toMatch(/"GhostBee\/\$\{info\.versionName/);
  });

  it('checks size, streaming SHA-256, package, versionCode and the pinned signer', () => {
    for (const s of [
      'if (received > size)',
      'if (received != size)',
      'MessageDigest.isEqual(',
      'PackageManager.GET_SIGNING_CERTIFICATES',
      'getPackageArchiveInfo(',
      'info.packageName != PACKAGE',
      'if (code <= versionCodeOf(installed))',
      'apkContentsSigners',
      'certs.size != 1 || certs[0] != PINNED_CERT',
      'normalizeCert(certSha256) != PINNED_CERT',
    ])
      expect(KT, s).toContain(s);
  });

  it('installs through a PackageInstaller session (no FileProvider), re-hashing the file', () => {
    expect(KT).toContain('PackageInstaller.SessionParams.MODE_FULL_INSTALL');
    expect(KT).toContain('session.commit(pending.intentSender)');
    expect(KT).toContain('file changed after verification');
    expect(KT).not.toMatch(/FileProvider/);
    expect(KT).toContain('Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES');
    expect(KT).toContain('canRequestPackageInstalls()');
  });

  it('deletes the file on every failure and after install', () => {
    // Each catch of download/install and every terminal installer status calls clean(ctx).
    expect(KT.match(/clean\(ctx\)/g)?.length).toBeGreaterThanOrEqual(6);
    expect(KT).toContain('File(ctx.cacheDir, DIR).deleteRecursively()');
  });

  it('accepts a test origin only from the build (loopback only), never at runtime', () => {
    expect(KT).toContain('BuildConfig.GHOST_UPDATE_TEST');
    expect(GRADLE).toContain("System.getenv('EXPO_PUBLIC_GHOST_UPDATE_TEST_ORIGIN')");
    expect(GRADLE).toContain('127\\.0\\.0\\.1|localhost');
    expect(GRADLE).toContain(`"\\"${UPDATE_TEST_TAG}=\${ghostUpdateTestOrigin}\\""`);
    expect(GRADLE).toMatch(/: '""'/);
  });
});
