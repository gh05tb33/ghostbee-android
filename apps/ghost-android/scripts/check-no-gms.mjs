#!/usr/bin/env node
/**
 * Release gate for GhostBee (ADR 0135): inspects a built APK and fails when it contains
 * Google Play Services / Firebase / Play Core / install-referrer / ML Kit code, or asks for any
 * permission other than INTERNET and REQUEST_INSTALL_PACKAGES (in-app update, ADR 0135 amendment
 * 2026-11-30), or allows backup / cleartext traffic, or contains the in-app update's test-build
 * origin (the "ghostbee-update-test" tag, modules/ghost-update), or is not the package
 * io.ghostbee.app, or has a live wallpaper service that anyone but the system could bind (its
 * `android:permission` must be BIND_WALLPAPER: a permission the service requires of the caller,
 * which the app itself never requests). Runs in CI after the
 * Gradle build (no Android SDK needed: the zip, the DEX string tables and the binary manifest are
 * read here directly).
 *
 *   node apps/ghost-android/scripts/check-no-gms.mjs path/to/app-release.apk [--json]
 *
 * Exit 0 = clean, 1 = a rule is broken, 2 = usage / unreadable APK.
 */
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

/** Type descriptors that must not appear in any classes*.dex. */
export const FORBIDDEN_DESCRIPTORS = [
  'Lcom/google/android/gms/',
  'Lcom/google/firebase/',
  'Lcom/google/android/play/core/',
  'Lcom/google/android/play/integrity/',
  'Lcom/android/installreferrer/',
  'Lcom/google/mlkit/',
  'Lcom/google/android/datatransport/',
  'Landroidx/credentials/playservices/',
];
/** Library marker files Gradle copies into the APK (META-INF/*.properties / *.version). */
export const FORBIDDEN_FILES = [/play-services/i, /firebase/i, /installreferrer/i, /mlkit/i];
export const ALLOWED_PERMISSIONS = new Set([
  'android.permission.INTERNET',
  'android.permission.REQUEST_INSTALL_PACKAGES',
]);
/**
 * Present only in a test build of the in-app update (EXPO_PUBLIC_GHOST_UPDATE_TEST_ORIGIN, in the
 * JS bundle and in the native BuildConfig); a release must not contain it.
 */
export const UPDATE_TEST_TAG = 'ghostbee-update-test';
/** The applicationId of the GhostBee app (app.config.ts APP_ID). */
export const EXPECTED_PACKAGE = 'io.ghostbee.app';
/** AndroidX adds this signature-level permission of the app itself; nothing else is allowed. */
const OWN_RECEIVER_PERMISSION = `${EXPECTED_PACKAGE}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`;

/* ------------------------------------------------------------------ zip */

export function readZip(buf) {
  const min = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('not a zip file (no end of central directory)');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('corrupt central directory');
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.push({ name, method, compSize, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  const data = (e) => {
    if (buf.readUInt32LE(e.local) !== 0x04034b50)
      throw new Error(`corrupt local header: ${e.name}`);
    const start = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    const raw = buf.subarray(start, start + e.compSize);
    if (e.method === 0) return raw;
    if (e.method === 8) return inflateRawSync(raw);
    throw new Error(`unsupported compression ${e.method}: ${e.name}`);
  };
  return { entries, data };
}

/* ------------------------------------------------------------------ binary AndroidManifest.xml */

function stringPool(buf, off) {
  const count = buf.readUInt32LE(off + 8);
  const flags = buf.readUInt32LE(off + 16);
  const stringsStart = buf.readUInt32LE(off + 20);
  const utf8 = (flags & 0x100) !== 0;
  const out = [];
  for (let i = 0; i < count; i++) {
    let p = off + stringsStart + buf.readUInt32LE(off + 28 + i * 4);
    if (utf8) {
      // utf16 length (1–2 bytes), then utf8 length (1–2 bytes), then bytes.
      p += buf[p] & 0x80 ? 2 : 1;
      let n = buf[p];
      if (n & 0x80) {
        n = ((n & 0x7f) << 8) | buf[p + 1];
        p += 2;
      } else p += 1;
      out.push(buf.toString('utf8', p, p + n));
    } else {
      let n = buf.readUInt16LE(p);
      if (n & 0x8000) {
        n = ((n & 0x7fff) << 16) | buf.readUInt16LE(p + 2);
        p += 4;
      } else p += 2;
      out.push(buf.toString('utf16le', p, p + n * 2));
    }
  }
  return out;
}

/** Elements with their attributes ({ name, attrs: { name: value } }) of a binary XML file. */
export function parseAxml(buf) {
  if (buf.readUInt16LE(0) !== 0x0003) throw new Error('not a binary XML file');
  let strings = [];
  const elements = [];
  let p = buf.readUInt16LE(2);
  while (p + 8 <= buf.length) {
    const type = buf.readUInt16LE(p);
    const headerSize = buf.readUInt16LE(p + 2);
    const size = buf.readUInt32LE(p + 4);
    if (size === 0) break;
    if (type === 0x0001) strings = stringPool(buf, p);
    else if (type === 0x0102) {
      const ext = p + headerSize;
      const name = strings[buf.readUInt32LE(ext + 4)] ?? '';
      const attrStart = buf.readUInt16LE(ext + 8);
      const attrSize = buf.readUInt16LE(ext + 10);
      const attrCount = buf.readUInt16LE(ext + 12);
      const attrs = {};
      for (let i = 0; i < attrCount; i++) {
        const a = ext + attrStart + i * attrSize;
        const an = strings[buf.readUInt32LE(a + 4)] ?? '';
        const raw = buf.readUInt32LE(a + 8);
        const dataType = buf[a + 15];
        const data = buf.readUInt32LE(a + 16);
        attrs[an] =
          raw !== 0xffffffff
            ? strings[raw]
            : dataType === 0x03
              ? strings[data]
              : dataType === 0x12
                ? data !== 0
                : data;
      }
      elements.push({ name, attrs });
    }
    p += size;
  }
  return { strings, elements };
}

/* ------------------------------------------------------------------ rules */

export const WALLPAPER_ACTION = 'android.service.wallpaper.WallpaperService';
export const BIND_WALLPAPER = 'android.permission.BIND_WALLPAPER';
const COMPONENTS = new Set(['activity', 'activity-alias', 'service', 'receiver', 'provider']);

/**
 * Live wallpaper services (a `<service>` with the WallpaperService action) of a parsed manifest.
 * The element list is flat (start tags in order); components don't nest, so an `<action>` belongs
 * to the component started last.
 */
export function wallpaperServices(elements) {
  const services = [];
  let cur = null;
  for (const el of elements) {
    if (COMPONENTS.has(el.name)) {
      cur =
        el.name === 'service'
          ? {
              name: String(el.attrs.name ?? ''),
              permission: el.attrs.permission ?? null,
              actions: [],
            }
          : null;
      if (cur) services.push(cur);
    } else if (el.name === 'queries' || el.name === 'application') cur = null;
    else if (el.name === 'action' && cur) cur.actions.push(String(el.attrs.name ?? ''));
  }
  return services
    .filter((sv) => sv.actions.includes(WALLPAPER_ACTION))
    .map(({ name, permission }) => ({ name, permission }));
}

export function wallpaperProblems(services) {
  return services
    .filter((sv) => sv.permission !== BIND_WALLPAPER)
    .map((sv) => `wallpaper service ${sv.name} is not protected by ${BIND_WALLPAPER}`);
}

export function inspectApk(buf) {
  const zip = readZip(buf);
  const problems = [];
  const gms = new Set();
  const dexes = zip.entries.filter((e) => /^classes\d*\.dex$/.test(e.name));
  if (!dexes.length) problems.push('no classes.dex in the APK');
  for (const e of dexes) {
    const dex = zip.data(e);
    for (const d of FORBIDDEN_DESCRIPTORS)
      if (dex.includes(Buffer.from(d, 'utf8'))) gms.add(`${e.name}: ${d}`);
  }
  for (const e of zip.entries)
    if (FORBIDDEN_FILES.some((re) => re.test(e.name)) && !e.name.endsWith('.dex'))
      gms.add(`file: ${e.name}`);
  if (gms.size) problems.push(...[...gms].map((g) => `Google code present: ${g}`));

  // The in-app update's test origin (test builds only): not in any DEX, not in the JS bundle.
  const tag = Buffer.from(UPDATE_TEST_TAG, 'utf8');
  for (const e of zip.entries)
    if (/^classes\d*\.dex$/.test(e.name) || e.name === 'assets/index.android.bundle')
      if (zip.data(e).includes(tag))
        problems.push(`update test origin present (${UPDATE_TEST_TAG}): ${e.name}`);

  let permissions = [];
  let application = null;
  let wallpapers = [];
  const manifest = zip.entries.find((e) => e.name === 'AndroidManifest.xml');
  if (!manifest) problems.push('no AndroidManifest.xml');
  else {
    const xml = parseAxml(zip.data(manifest));
    permissions = xml.elements
      .filter((el) => el.name === 'uses-permission' || el.name === 'uses-permission-sdk-23')
      .map((el) => String(el.attrs.name ?? ''));
    application = xml.elements.find((el) => el.name === 'application')?.attrs ?? null;
    const pkg = xml.elements.find((el) => el.name === 'manifest')?.attrs.package;
    if (pkg !== EXPECTED_PACKAGE)
      problems.push(`manifest package is ${pkg ?? '(none)'}, expected ${EXPECTED_PACKAGE}`);
    problems.push(...permissionProblems(permissions));
    wallpapers = wallpaperServices(xml.elements);
    problems.push(...wallpaperProblems(wallpapers));
    if (application) {
      if (application.allowBackup !== false) problems.push('android:allowBackup is not false');
      if (application.usesCleartextTraffic === true)
        problems.push('android:usesCleartextTraffic is true');
      if (application.debuggable === true)
        problems.push('android:debuggable is true (not a release build)');
    } else problems.push('no <application> in the manifest');
    for (const s of xml.strings)
      if (/^com\.google\.(android\.gms|firebase)\b/.test(s))
        problems.push(`manifest mentions ${s}`);
  }
  return { problems, permissions, application, wallpapers, dexCount: dexes.length };
}

export function permissionProblems(permissions) {
  return permissions
    .filter((p) => !ALLOWED_PERMISSIONS.has(p) && p !== OWN_RECEIVER_PERMISSION)
    .map((p) => `extra permission: ${p}`);
}

/* ------------------------------------------------------------------ CLI */

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) {
    console.error('usage: node scripts/check-no-gms.mjs <app-release.apk> [--json]');
    process.exit(2);
  }
  let r;
  try {
    r = inspectApk(readFileSync(file));
  } catch (e) {
    console.error(`check-no-gms: cannot read ${file}: ${e.message}`);
    process.exit(2);
  }
  if (args.includes('--json')) console.log(JSON.stringify(r, null, 2));
  else {
    console.log(`check-no-gms: ${file}`);
    console.log(`  dex files: ${r.dexCount}`);
    console.log(`  permissions: ${r.permissions.join(', ') || '(none)'}`);
    console.log(
      `  live wallpapers: ${r.wallpapers.map((w) => w.name.split('.').pop()).join(', ') || '(none)'}`,
    );
    for (const p of r.problems) console.log(`  FAIL ${p}`);
    if (!r.problems.length)
      console.log(
        '  OK: no Google Play Services / Firebase code, INTERNET + REQUEST_INSTALL_PACKAGES only',
      );
  }
  process.exit(r.problems.length ? 1 : 0);
}
