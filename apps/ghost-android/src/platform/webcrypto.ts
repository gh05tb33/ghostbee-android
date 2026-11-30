/**
 * Hermes has no WebCrypto `crypto.subtle`. The Ghost protocol reference helpers in
 * @ghostbee/shared/ghost (`ghostPhraseProof`, `solveGhostPow`) use `crypto.subtle.digest`, so the
 * app installs exactly that one function, SHA-256 only (audited @noble/hashes), before anything
 * else runs. Nothing else of WebCrypto is provided; any other algorithm throws.
 */
import { sha256 } from '@noble/hashes/sha2.js';

type Digestable = ArrayBuffer | ArrayBufferView;

const toBytes = (d: Digestable): Uint8Array =>
  d instanceof ArrayBuffer
    ? new Uint8Array(d)
    : new Uint8Array(d.buffer, d.byteOffset, d.byteLength);

export function digestSha256(
  algorithm: string | { name: string },
  data: Digestable,
): Promise<ArrayBuffer> {
  const name = typeof algorithm === 'string' ? algorithm : algorithm?.name;
  if (String(name).toUpperCase() !== 'SHA-256')
    return Promise.reject(new Error(`digest: only SHA-256 is available (${String(name)})`));
  const out = sha256(toBytes(data));
  return Promise.resolve(
    out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength) as ArrayBuffer,
  );
}

export function installSubtleDigest(target: { crypto?: unknown } = globalThis as never): void {
  const c = (target.crypto ?? {}) as { subtle?: { digest?: unknown } };
  if (typeof c.subtle?.digest === 'function') return;
  const subtle = { ...(c.subtle ?? {}), digest: digestSha256 };
  try {
    Object.defineProperty(c, 'subtle', { value: subtle, configurable: true });
  } catch {
    (c as { subtle: unknown }).subtle = subtle;
  }
  if (!target.crypto) Object.defineProperty(target, 'crypto', { value: c, configurable: true });
}
