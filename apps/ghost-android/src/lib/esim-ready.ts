/**
 * What stops this phone from adding the eSIM, from the two no-permission checks of
 * modules/ghost-secure (`esimStatus`):
 *
 * - `secondaryUser`: a secondary user or profile. GrapheneOS adds eSIMs only in the Owner user, so
 *   the code has to be added there (open GhostBee in the Owner user, or type the code there).
 * - `supportOff`: EuiccManager.isEnabled() is false: GrapheneOS "eSIM support" is off (Settings ›
 *   Network & internet), or the phone has no eSIM. Turning it on needs a restart.
 *
 * Unknown values (no native module, old Android) never block: the normal steps show.
 */
export type EsimBlocker = 'secondaryUser' | 'supportOff';

export function esimBlocker(r: {
  euiccEnabled: boolean | null;
  systemUser: boolean | null;
}): EsimBlocker | null {
  if (r.systemUser === false) return 'secondaryUser';
  if (r.euiccEnabled === false) return 'supportOff';
  return null;
}
