/**
 * Local Expo module (Android only, autolinked from ./modules): FLAG_SECURE, a sensitive clipboard
 * copy that can be cleared later, starting a Settings screen (or this app's App info), and the
 * eSIM readiness of the phone (eSIM support on, Owner user). See GhostSecureModule.kt.
 * Every call is a no-op when the native module is missing (e.g. a JS-only test runtime).
 */
import { requireOptionalNativeModule } from 'expo';

export interface GhostSecureNative {
  setSecure(on: boolean): Promise<boolean>;
  copy(text: string, sensitive: boolean): Promise<boolean>;
  clearIfOurs(): Promise<'none' | 'cleared' | 'changed' | 'unknown'>;
  openSettings(actions: string[]): Promise<string>;
  /** This app's App info screen (permissions); false when it could not be opened. */
  openAppSettings(): Promise<boolean>;
  /**
   * `euiccEnabled`: EuiccManager.isEnabled() (false: GrapheneOS "eSIM support" off, or no eSIM);
   * `systemUser`: UserManager.isSystemUser() (eSIMs are added in the Owner user only). Null when
   * unknown. No permission needed.
   */
  esimStatus(): Promise<{ euiccEnabled: boolean | null; systemUser: boolean | null }>;
}

export const GhostSecure = requireOptionalNativeModule<GhostSecureNative>('GhostSecure');
