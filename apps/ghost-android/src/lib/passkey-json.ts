/**
 * WebAuthn JSON between the API (base64url, strict shapes of @ghostbee/shared) and Android
 * Credential Manager via react-native-passkey (whose answers may use standard base64 or padding).
 */
import type {
  GhostPasskeyCreationOptions,
  GhostPasskeyRegisterRequest,
  GhostPasskeyRequestOptions,
  GhostPasskeySigninRequest,
} from '@ghostbee/shared/ghost';

type Attestation = GhostPasskeyRegisterRequest['credential'];
type Assertion = GhostPasskeySigninRequest['credential'];
type Loose = Record<string, unknown>;

/** base64 / base64url (any padding) → base64url without padding. */
export const toB64url = (v: string) =>
  v.trim().replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const obj = (v: unknown): Loose => (v && typeof v === 'object' ? (v as Loose) : {});

export function creationJson(o: GhostPasskeyCreationOptions['publicKey']) {
  return {
    challenge: o.challenge,
    rp: o.rp,
    user: o.user,
    pubKeyCredParams: o.pubKeyCredParams,
    timeout: o.timeout,
    attestation: o.attestation,
    authenticatorSelection: o.authenticatorSelection,
    excludeCredentials: o.excludeCredentials,
  };
}

export function requestJson(o: GhostPasskeyRequestOptions['publicKey']) {
  return {
    challenge: o.challenge,
    rpId: o.rpId,
    timeout: o.timeout,
    userVerification: o.userVerification,
    allowCredentials: o.allowCredentials,
  };
}

export function toAttestation(raw: unknown): Attestation {
  const r = obj(raw);
  const resp = obj(r.response);
  const id = str(r.id) ?? str(r.rawId);
  const clientDataJSON = str(resp.clientDataJSON);
  const attestationObject = str(resp.attestationObject);
  if (!id || !clientDataJSON || !attestationObject) throw new Error('incomplete passkey answer');
  const transports = Array.isArray(resp.transports)
    ? resp.transports.filter((t): t is string => typeof t === 'string').slice(0, 8)
    : undefined;
  return {
    id: toB64url(id),
    rawId: toB64url(str(r.rawId) ?? id),
    type: 'public-key',
    response: {
      clientDataJSON: toB64url(clientDataJSON),
      attestationObject: toB64url(attestationObject),
      ...(transports?.length ? { transports } : {}),
    },
  };
}

export function toAssertion(raw: unknown): Assertion {
  const r = obj(raw);
  const resp = obj(r.response);
  const id = str(r.id) ?? str(r.rawId);
  const clientDataJSON = str(resp.clientDataJSON);
  const authenticatorData = str(resp.authenticatorData);
  const signature = str(resp.signature);
  if (!id || !clientDataJSON || !authenticatorData || !signature)
    throw new Error('incomplete passkey answer');
  const userHandle = str(resp.userHandle);
  return {
    id: toB64url(id),
    rawId: toB64url(str(r.rawId) ?? id),
    type: 'public-key',
    response: {
      clientDataJSON: toB64url(clientDataJSON),
      authenticatorData: toB64url(authenticatorData),
      signature: toB64url(signature),
      ...(userHandle ? { userHandle: toB64url(userHandle) } : {}),
    },
  };
}

/** The user closed the system sheet: not an error worth showing. */
export function isPasskeyCancel(e: unknown): boolean {
  const err = obj(e);
  const text = `${String(err.error ?? '')} ${String(err.message ?? '')} ${String(err.code ?? '')}`;
  return /cancel|UserCancelled|NotAllowed/i.test(text);
}

export function isNoCredential(e: unknown): boolean {
  const err = obj(e);
  const text = `${String(err.error ?? '')} ${String(err.message ?? '')}`;
  return /NoCredential|no credentials|NoCredentialException/i.test(text);
}
