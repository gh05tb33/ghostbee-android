/**
 * GhostBee live wallpapers (modules/ghost-wallpaper; the list is live-wallpapers.json, shared with
 * the config plugin and ghostbee.io). Platform-free: the native module is passed in, so tests run
 * it with a fake.
 */

import SPEC from '../../live-wallpapers.json';
import type {
  GhostWallpaperNative,
  LiveResult,
  StillResult,
} from '../../modules/ghost-wallpaper/index';

export type WallpaperId =
  | 'rain'
  | 'radar'
  | 'eye'
  | 'online'
  | 'glitch'
  | 'crt'
  | 'terminal'
  | 'wire'
  | 'hive'
  | 'stars';

export interface WallpaperStyle {
  id: WallpaperId;
  /** Service class, e.g. io.ghostbee.app.wallpaper.CodeRainWallpaper. */
  className: string;
  /** `package/class` (ComponentName.flattenToString). */
  component: string;
  fps: number;
  /** First app versionCode with this style (2 = 0.2.0 for the first four, 3 = 0.3.0). */
  minVersionCode: number;
}

export const WALLPAPERS: readonly WallpaperStyle[] = SPEC.styles.map((s) => ({
  id: s.id as WallpaperId,
  className: s.class,
  component: s.component,
  fps: s.fps,
  minVersionCode: (s as { minVersionCode?: number }).minVersionCode ?? SPEC.versionCode,
}));

/** What the screen says after a tap (i18n key under `wallpapers.`), or null for nothing. */
export type WallpaperNote = 'chooser' | 'blocked' | 'failed' | 'stillChooser' | 'stillFailed';

export function liveNote(r: LiveResult): WallpaperNote | null {
  return r === 'direct'
    ? null
    : r === 'chooser'
      ? 'chooser'
      : r === 'blocked'
        ? 'blocked'
        : 'failed';
}

export function stillNote(r: StillResult): WallpaperNote | null {
  return r === 'crop'
    ? null
    : r === 'chooser'
      ? 'stillChooser'
      : r === 'blocked'
        ? 'blocked'
        : 'stillFailed';
}

export interface Wallpapers {
  /** False without the native module (then every call answers "none" / null). */
  available: boolean;
  setLive(id: WallpaperId): Promise<LiveResult>;
  setStill(id: WallpaperId): Promise<StillResult>;
  /** The style set on the home screen now, if it is one of ours. */
  current(): Promise<WallpaperId | null>;
}

const byId = (id: WallpaperId) => WALLPAPERS.find((w) => w.id === id);

export function createWallpapers(native: GhostWallpaperNative | null | undefined): Wallpapers {
  return {
    available: !!native,
    async setLive(id) {
      const w = byId(id);
      if (!native || !w) return 'none';
      try {
        return await native.setLive(w.className);
      } catch {
        return 'none';
      }
    },
    async setStill(id) {
      if (!native || !byId(id)) return 'none';
      try {
        return await native.setStill(id);
      } catch {
        return 'none';
      }
    },
    async current() {
      if (!native) return null;
      try {
        const cls = await native.currentLive();
        return WALLPAPERS.find((w) => w.className === cls)?.id ?? null;
      } catch {
        return null;
      }
    },
  };
}
