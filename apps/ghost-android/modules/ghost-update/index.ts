/**
 * Local Expo module (Android only, autolinked from ./modules): the in-app update. Downloads a
 * GhostBee APK from ghostbee.io/download, verifies it (size, SHA-256, package, newer versionCode,
 * signing certificate pinned in the app) and installs it through a PackageInstaller session. See
 * android/src/main/java/io/ghostbee/app/update/GhostUpdateModule.kt. Missing (null) in a JS-only
 * test runtime.
 */
import { type EventSubscription, requireOptionalNativeModule } from 'expo';

/** Error codes of download() / install() (Promise rejections carry them as `code`). */
export type UpdateErrorCode =
  | 'url'
  | 'size'
  | 'hash'
  | 'cert'
  | 'package'
  | 'downgrade'
  | 'unreadable'
  | 'http'
  | 'network'
  | 'cancelled'
  | 'busy'
  | 'not_verified'
  | 'install'
  | 'unavailable';

export interface InstallStatusEvent {
  status: 'pending' | 'success' | 'failure';
  /** pending_user_action | success | aborted | blocked | conflict | incompatible | invalid | storage | failure | no_installer */
  code: string;
  message: string;
}

export interface GhostUpdateNative {
  installed(): Promise<{ versionCode: number; versionName: string } | null>;
  /** The pinned signing certificate SHA-256 (upper-case hex, no colons). */
  pinnedCert(): Promise<string>;
  /** "Install unknown apps" is allowed for GhostBee. */
  canInstall(): Promise<boolean>;
  /** Settings › Install unknown apps › GhostBee; false when it could not be opened. */
  openInstallSettings(): Promise<boolean>;
  download(
    url: string,
    size: number,
    sha256: string,
    certSha256: string | null,
  ): Promise<{ versionCode: number; versionName: string }>;
  cancel(): Promise<boolean>;
  /** "committed" (statuses follow as onInstallStatus) or "needs_permission". */
  install(): Promise<'committed' | 'needs_permission'>;
  cleanup(): Promise<boolean>;
  addListener(
    event: 'onProgress',
    cb: (e: { received: number; total: number }) => void,
  ): EventSubscription;
  addListener(event: 'onInstallStatus', cb: (e: InstallStatusEvent) => void): EventSubscription;
}

export const GhostUpdate = requireOptionalNativeModule<GhostUpdateNative>('GhostUpdate');
