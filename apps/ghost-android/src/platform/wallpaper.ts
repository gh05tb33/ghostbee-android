/** The live wallpapers of modules/ghost-wallpaper (lib/wallpapers.ts on the real native module). */
import { GhostWallpaper } from '../../modules/ghost-wallpaper';
import { createWallpapers } from '../lib/wallpapers';

export const wallpapers = createWallpapers(GhostWallpaper);
