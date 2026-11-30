/**
 * Local Expo module (Android only, autolinked from ./modules): GhostBee's live wallpapers (ten
 * WallpaperService classes, one per style) and the calls that open the system screens to set
 * them. See android/src/main/java/io/ghostbee/app/wallpaper. The app needs no permission for any
 * of it: the system sets the wallpaper. Missing (null) in a JS-only test runtime.
 */
import { requireOptionalNativeModule } from 'expo';

/** "direct": the preview of that wallpaper; "chooser": the live wallpaper list. */
export type LiveResult = 'direct' | 'chooser' | 'blocked' | 'none';
/** "crop": the system crop-and-set screen; "chooser": the "Use as" app chooser. */
export type StillResult = 'crop' | 'chooser' | 'blocked' | 'none';

export interface GhostWallpaperNative {
  /** Fully-qualified service class (live-wallpapers.json `class`). */
  setLive(className: string): Promise<LiveResult>;
  /** Class name of our live wallpaper on the home screen now, or null. */
  currentLive(): Promise<string | null>;
  /** Still image of a style id (rain, radar, eye, online). */
  setStill(id: string): Promise<StillResult>;
}

export const GhostWallpaper = requireOptionalNativeModule<GhostWallpaperNative>('GhostWallpaper');
