export interface WallpaperService {
  name: string;
  permission: unknown;
}
export interface ApkReport {
  problems: string[];
  permissions: string[];
  application: Record<string, unknown> | null;
  wallpapers: WallpaperService[];
  dexCount: number;
}
export const FORBIDDEN_DESCRIPTORS: string[];
export const ALLOWED_PERMISSIONS: Set<string>;
export const UPDATE_TEST_TAG: string;
export const WALLPAPER_ACTION: string;
export const BIND_WALLPAPER: string;
export function inspectApk(buf: Buffer): ApkReport;
export function parseAxml(buf: Buffer): {
  strings: string[];
  elements: { name: string; attrs: Record<string, unknown> }[];
};
export function permissionProblems(permissions: string[]): string[];
export function wallpaperServices(
  elements: { name: string; attrs: Record<string, unknown> }[],
): WallpaperService[];
export function wallpaperProblems(services: WallpaperService[]): string[];
