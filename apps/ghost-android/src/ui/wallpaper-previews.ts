/**
 * Still previews of the live wallpapers: the system picker thumbnails the APK already has
 * (modules/ghost-wallpaper res/drawable-nodpi/ghost_wallpaper_thumb_<id>.jpg, 360 × 800, from
 * scripts/wallpapers.mjs), by resource name: no second copy in the JS assets (the APK must stay
 * under the 25 MiB ghostbee.io download limit).
 */
import type { ImageSourcePropType } from 'react-native';
import { WALLPAPERS, type WallpaperId } from '../lib/wallpapers';

export const WALLPAPER_PREVIEWS = Object.fromEntries(
  WALLPAPERS.map((w) => [w.id, { uri: `ghost_wallpaper_thumb_${w.id}` }]),
) as Record<WallpaperId, ImageSourcePropType>;
