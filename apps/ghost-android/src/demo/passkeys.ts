/**
 * DEMO mode only: a fake passkey authenticator for platform/passkeys.ts, so the passkey screens
 * work on an emulator without a provider (Credential Manager would refuse the debug signature for
 * ghostbee.io anyway). Credentials live in memory for this JS run; sign-in offers the newest one,
 * and fails like Credential Manager's NoCredentialException when the fake API no longer knows it.
 */
import type { GhostClient } from '@ghostbee/api-client/ghost';
import type { GhostPasskey, GhostSessionToken } from '@ghostbee/shared/ghost';

const created: string[] = [];
const b64url = (n: number) => {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  return Array.from({ length: n }, () => a[Math.floor(Math.random() * a.length)]).join('');
};
const fakeBytes = (label: string) => b64url(24 + label.length);

export async function demoAddPasskey(api: GhostClient): Promise<GhostPasskey> {
  const opts = await api.passkey.registerOptions();
  const id = `demo-${b64url(22)}`;
  const p = await api.passkey.registerVerify({
    body: {
      challengeId: opts.challengeId,
      credential: {
        id,
        rawId: id,
        type: 'public-key',
        response: {
          clientDataJSON: fakeBytes('clientDataJSON'),
          attestationObject: fakeBytes('attestationObject'),
          transports: ['internal', 'hybrid'],
        },
      },
    },
  });
  created.push(id);
  return p;
}

export async function demoSignInWithPasskey(api: GhostClient): Promise<GhostSessionToken> {
  const opts = await api.passkey.signinOptions();
  const id = created[created.length - 1];
  const none = new Error('NoCredentialException: no demo passkey');
  if (!id) throw none;
  try {
    return await api.passkey.signinVerify({
      body: {
        challengeId: opts.challengeId,
        credential: {
          id,
          rawId: id,
          type: 'public-key',
          response: {
            clientDataJSON: fakeBytes('clientDataJSON'),
            authenticatorData: fakeBytes('authenticatorData'),
            signature: fakeBytes('signature'),
          },
        },
      },
    });
  } catch {
    // Removed (or every passkey dropped by a phrase rotation): like a provider with no match.
    throw none;
  }
}
