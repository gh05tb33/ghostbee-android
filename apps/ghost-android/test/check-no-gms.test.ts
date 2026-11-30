import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  ALLOWED_PERMISSIONS,
  BIND_WALLPAPER,
  inspectApk,
  parseAxml,
  permissionProblems,
  UPDATE_TEST_TAG,
  WALLPAPER_ACTION,
} from '../scripts/check-no-gms.mjs';

const INTERNET = 'android.permission.INTERNET';
const INSTALL = 'android.permission.REQUEST_INSTALL_PACKAGES';

/* A minimal zip writer (deflate) and binary-XML writer, enough to exercise the checker. */

function zip(files: Record<string, Buffer>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const n = Buffer.from(name);
    const data = deflateRawSync(content);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(content.length, 22);
    lh.writeUInt16LE(n.length, 26);
    locals.push(lh, n, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(content.length, 24);
    ch.writeUInt16LE(n.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

type Attr = { name: string; str?: string; bool?: boolean };
function axml(elements: { name: string; attrs: Attr[] }[]): Buffer {
  const strings: string[] = [];
  const idx = (s: string) => {
    let i = strings.indexOf(s);
    if (i < 0) i = strings.push(s) - 1;
    return i;
  };
  for (const e of elements) {
    idx(e.name);
    for (const a of e.attrs) {
      idx(a.name);
      if (a.str !== undefined) idx(a.str);
    }
  }
  const body = strings.map((s) => {
    const b = Buffer.alloc(2 + s.length * 2 + 2);
    b.writeUInt16LE(s.length, 0);
    b.write(s, 2, 'utf16le');
    return b;
  });
  const offsets = Buffer.alloc(strings.length * 4);
  let o = 0;
  body.forEach((b, i) => {
    offsets.writeUInt32LE(o, i * 4);
    o += b.length;
  });
  const poolHeader = Buffer.alloc(28);
  const poolBody = Buffer.concat(body);
  poolHeader.writeUInt16LE(0x0001, 0);
  poolHeader.writeUInt16LE(28, 2);
  poolHeader.writeUInt32LE(28 + offsets.length + poolBody.length, 4);
  poolHeader.writeUInt32LE(strings.length, 8);
  poolHeader.writeUInt32LE(0, 16);
  poolHeader.writeUInt32LE(28 + offsets.length, 20);
  const pool = Buffer.concat([poolHeader, offsets, poolBody]);
  const chunks = elements.map((e) => {
    const c = Buffer.alloc(16 + 20 + e.attrs.length * 20);
    c.writeUInt16LE(0x0102, 0);
    c.writeUInt16LE(16, 2);
    c.writeUInt32LE(c.length, 4);
    c.writeUInt32LE(0xffffffff, 16);
    c.writeUInt32LE(idx(e.name), 20);
    c.writeUInt16LE(20, 24);
    c.writeUInt16LE(20, 26);
    c.writeUInt16LE(e.attrs.length, 28);
    e.attrs.forEach((a, i) => {
      const p = 36 + i * 20;
      c.writeUInt32LE(0xffffffff, p);
      c.writeUInt32LE(idx(a.name), p + 4);
      c.writeUInt32LE(a.str !== undefined ? idx(a.str) : 0xffffffff, p + 8);
      c.writeUInt16LE(8, p + 12);
      c.writeUInt8(a.str !== undefined ? 0x03 : 0x12, p + 15);
      c.writeUInt32LE(a.str !== undefined ? idx(a.str) : a.bool ? 0xffffffff : 0, p + 16);
    });
    return c;
  });
  const head = Buffer.alloc(8);
  head.writeUInt16LE(0x0003, 0);
  head.writeUInt16LE(8, 2);
  const all = Buffer.concat([head, pool, ...chunks]);
  all.writeUInt32LE(all.length, 4);
  return all;
}

const manifest = (
  perms: string[],
  app: Attr[] = [{ name: 'allowBackup', bool: false }],
  pkg = 'io.ghostbee.app',
) =>
  axml([
    { name: 'manifest', attrs: [{ name: 'package', str: pkg }] },
    ...perms.map((p) => ({ name: 'uses-permission', attrs: [{ name: 'name', str: p }] })),
    { name: 'application', attrs: app },
  ]);
const cleanDex = Buffer.from(
  'dex\n035\0Landroidx/credentials/CredentialManager;Lexpo/modules/core/Foo;',
);

describe('check-no-gms', () => {
  it('allows exactly INTERNET and REQUEST_INSTALL_PACKAGES (in-app update, 2026-11-30)', () => {
    expect([...ALLOWED_PERMISSIONS].sort()).toEqual([INTERNET, INSTALL]);
  });

  it('passes a clean APK (INTERNET + REQUEST_INSTALL_PACKAGES, no backup)', () => {
    const r = inspectApk(
      zip({
        'AndroidManifest.xml': manifest([INTERNET, INSTALL]),
        'classes.dex': cleanDex,
      }),
    );
    expect(r.problems).toEqual([]);
    expect(r.permissions).toEqual([INTERNET, INSTALL]);
  });

  it('still flags the permissions next to it (packages, storage, query all packages)', () => {
    expect(
      permissionProblems([
        INTERNET,
        INSTALL,
        'android.permission.REQUEST_DELETE_PACKAGES',
        'android.permission.INSTALL_PACKAGES',
        'android.permission.QUERY_ALL_PACKAGES',
        'android.permission.MANAGE_EXTERNAL_STORAGE',
      ]),
    ).toEqual([
      'extra permission: android.permission.REQUEST_DELETE_PACKAGES',
      'extra permission: android.permission.INSTALL_PACKAGES',
      'extra permission: android.permission.QUERY_ALL_PACKAGES',
      'extra permission: android.permission.MANAGE_EXTERNAL_STORAGE',
    ]);
  });

  it('fails a test build of the in-app update (test origin tag in a dex or the JS bundle)', () => {
    const tagged = Buffer.from(`xx${UPDATE_TEST_TAG}=http://127.0.0.1:8799yy`);
    const dex = inspectApk(
      zip({
        'AndroidManifest.xml': manifest([INTERNET, INSTALL]),
        'classes.dex': cleanDex,
        'classes4.dex': tagged,
      }),
    );
    expect(dex.problems).toEqual([`update test origin present (${UPDATE_TEST_TAG}): classes4.dex`]);
    const js = inspectApk(
      zip({
        'AndroidManifest.xml': manifest([INTERNET, INSTALL]),
        'classes.dex': cleanDex,
        'assets/index.android.bundle': Buffer.from(`var a={tag:"${UPDATE_TEST_TAG}"};`),
      }),
    );
    expect(js.problems).toEqual([
      `update test origin present (${UPDATE_TEST_TAG}): assets/index.android.bundle`,
    ]);
  });

  it('finds Play Services / Firebase classes in any dex and library marker files', () => {
    const r = inspectApk(
      zip({
        'AndroidManifest.xml': manifest(['android.permission.INTERNET']),
        'classes.dex': cleanDex,
        'classes2.dex': Buffer.from('xxLcom/google/android/gms/common/GoogleApiAvailability;yy'),
        'classes3.dex': Buffer.from('Lcom/google/firebase/FirebaseApp;'),
        'META-INF/play-services-basement.properties': Buffer.from('version=18'),
      }),
    );
    expect(r.problems.join('\n')).toMatch(/classes2\.dex: Lcom\/google\/android\/gms\//);
    expect(r.problems.join('\n')).toMatch(/classes3\.dex: Lcom\/google\/firebase\//);
    expect(r.problems.join('\n')).toMatch(/play-services-basement/);
  });

  it('flags extra permissions, backup and cleartext', () => {
    const r = inspectApk(
      zip({
        'AndroidManifest.xml': manifest(
          [
            'android.permission.INTERNET',
            'android.permission.ACCESS_NETWORK_STATE',
            'io.ghostbee.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
            'other.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
          ],
          [
            { name: 'allowBackup', bool: true },
            { name: 'usesCleartextTraffic', bool: true },
          ],
        ),
        'classes.dex': cleanDex,
      }),
    );
    expect(r.problems).toEqual([
      'extra permission: android.permission.ACCESS_NETWORK_STATE',
      'extra permission: other.app.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
      'android:allowBackup is not false',
      'android:usesCleartextTraffic is true',
    ]);
  });

  it('fails an APK that is not io.ghostbee.app (e.g. the old io.roambee.ghost id)', () => {
    const r = inspectApk(
      zip({
        'AndroidManifest.xml': manifest(
          ['android.permission.INTERNET'],
          [{ name: 'allowBackup', bool: false }],
          'io.roambee.ghost',
        ),
        'classes.dex': cleanDex,
      }),
    );
    expect(r.problems).toEqual(['manifest package is io.roambee.ghost, expected io.ghostbee.app']);
  });

  it('parses binary XML attributes', () => {
    const x = parseAxml(manifest(['android.permission.INTERNET']));
    expect(x.elements.map((e: { name: string }) => e.name)).toEqual([
      'manifest',
      'uses-permission',
      'application',
    ]);
    expect(permissionProblems(['android.permission.CAMERA'])).toEqual([
      'extra permission: android.permission.CAMERA',
    ]);
  });

  // Live wallpapers (0.2.0): services the system binds. BIND_WALLPAPER is the service's own
  // android:permission (required of the caller), never a <uses-permission> of the app.
  const wallpaperApk = (
    servicePermission: string | null,
    perms = ['android.permission.INTERNET'],
  ) =>
    zip({
      'AndroidManifest.xml': axml([
        { name: 'manifest', attrs: [{ name: 'package', str: 'io.ghostbee.app' }] },
        ...perms.map((p) => ({ name: 'uses-permission', attrs: [{ name: 'name', str: p }] })),
        { name: 'queries', attrs: [] },
        { name: 'action', attrs: [{ name: 'name', str: 'android.intent.action.VIEW' }] },
        { name: 'application', attrs: [{ name: 'allowBackup', bool: false }] },
        { name: 'activity', attrs: [{ name: 'name', str: 'io.ghostbee.app.MainActivity' }] },
        { name: 'intent-filter', attrs: [] },
        { name: 'action', attrs: [{ name: 'name', str: 'android.intent.action.MAIN' }] },
        {
          name: 'service',
          attrs: [
            { name: 'name', str: 'io.ghostbee.app.wallpaper.CodeRainWallpaper' },
            ...(servicePermission ? [{ name: 'permission', str: servicePermission }] : []),
            { name: 'exported', bool: true },
          ],
        },
        { name: 'intent-filter', attrs: [] },
        { name: 'action', attrs: [{ name: 'name', str: WALLPAPER_ACTION }] },
        { name: 'meta-data', attrs: [{ name: 'name', str: 'android.service.wallpaper' }] },
        {
          name: 'provider',
          attrs: [{ name: 'name', str: 'io.ghostbee.app.wallpaper.GhostWallpaperImageProvider' }],
        },
      ]),
      'classes.dex': cleanDex,
    });

  it('passes live wallpaper services protected by BIND_WALLPAPER (no new permission)', () => {
    const r = inspectApk(wallpaperApk(BIND_WALLPAPER));
    expect(r.problems).toEqual([]);
    expect(r.permissions).toEqual(['android.permission.INTERNET']);
    expect(r.wallpapers).toEqual([
      { name: 'io.ghostbee.app.wallpaper.CodeRainWallpaper', permission: BIND_WALLPAPER },
    ]);
  });

  it('fails an unprotected wallpaper service, and any new uses-permission', () => {
    expect(inspectApk(wallpaperApk(null)).problems).toEqual([
      `wallpaper service io.ghostbee.app.wallpaper.CodeRainWallpaper is not protected by ${BIND_WALLPAPER}`,
    ]);
    const r = inspectApk(
      wallpaperApk(BIND_WALLPAPER, [
        'android.permission.INTERNET',
        'android.permission.SET_WALLPAPER',
        BIND_WALLPAPER,
      ]),
    );
    expect(r.problems).toEqual([
      'extra permission: android.permission.SET_WALLPAPER',
      `extra permission: ${BIND_WALLPAPER}`,
    ]);
  });

  it('rejects something that is not a zip', () => {
    expect(() => inspectApk(Buffer.from('hello'))).toThrow();
  });
});
