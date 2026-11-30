/**
 * Client-side check of a refund address for the order's network: format and checksum, so a typo
 * is caught before staff try to pay it. A hint only (the screen still lets the API decide); the
 * API accepts any `[A-Za-z0-9:_-]{20,120}` today.
 *
 * - bitcoin: bech32 / bech32m (bc1…, segwit v0 / taproot) or base58check P2PKH / P2SH (1… / 3…).
 * - EVM (ethereum, bsc, polygon, arbitrum, base): 0x + 40 hex; mixed case must be a valid EIP-55
 *   checksum (all lower / all upper case has none to check).
 * - tron: base58check, 21 bytes starting with 0x41 (T…).
 * - ton: user-friendly base64 / base64url, 36 bytes with a CRC16-XModem tag, or raw `wc:hex64`.
 * - solana: base58, 32 bytes (no checksum exists).
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

export type AddressProblem = 'format' | 'checksum';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58(s: string): Uint8Array | null {
  let n = 0n;
  for (const c of s) {
    const v = B58.indexOf(c);
    if (v < 0) return null;
    n = n * 58n + BigInt(v);
  }
  const bytes: number[] = [];
  while (n > 0n) {
    bytes.unshift(Number(n % 256n));
    n /= 256n;
  }
  for (const c of s) {
    if (c !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

/** Payload of a base58check string, or 'format' / 'checksum'. */
function base58check(s: string): Uint8Array | AddressProblem {
  const b = base58(s);
  if (!b || b.length < 5) return 'format';
  const body = b.slice(0, -4);
  const sum = sha256(sha256(body)).slice(0, 4);
  return sum.every((x, i) => x === b[b.length - 4 + i]) ? body : 'checksum';
}

const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
function polymod(values: number[]): number {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= G[i]!;
  }
  return chk >>> 0;
}

function bitcoin(a: string): AddressProblem | null {
  const lower = a.toLowerCase();
  if (lower.startsWith('bc1')) {
    if (a !== lower && a !== a.toUpperCase()) return 'format';
    const data = [...lower.slice(3)].map((c) => BECH.indexOf(c));
    if (data.length < 14 || data.length > 87 || data.some((d) => d < 0)) return 'format';
    const hrp = [...'bc'].map((c) => c.charCodeAt(0));
    const expanded = [...hrp.map((c) => c >> 5), 0, ...hrp.map((c) => c & 31)];
    const pm = polymod([...expanded, ...data]);
    // bech32 for witness v0, bech32m for v1+ (BIP 350).
    const want = data[0] === 0 ? 1 : 0x2bc830a3;
    return pm === want ? null : 'checksum';
  }
  if (!/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(a)) return 'format';
  const p = base58check(a);
  if (typeof p === 'string') return p;
  return p.length === 21 && (p[0] === 0x00 || p[0] === 0x05) ? null : 'format';
}

function evm(a: string): AddressProblem | null {
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return 'format';
  const hex = a.slice(2);
  if (hex === hex.toLowerCase() || hex === hex.toUpperCase()) return null;
  const hash = bytesToHex(keccak_256(utf8ToBytes(hex.toLowerCase())));
  for (let i = 0; i < 40; i++) {
    const c = hex[i]!;
    if (/[a-f]/i.test(c)) {
      const upper = Number.parseInt(hash[i]!, 16) >= 8;
      if (upper !== (c === c.toUpperCase())) return 'checksum';
    }
  }
  return null;
}

function tron(a: string): AddressProblem | null {
  if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)) return 'format';
  const p = base58check(a);
  if (typeof p === 'string') return p;
  return p.length === 21 && p[0] === 0x41 ? null : 'format';
}

function crc16(b: Uint8Array): number {
  let crc = 0;
  for (const x of b) {
    crc ^= x << 8;
    for (let i = 0; i < 8; i++)
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

function ton(a: string): AddressProblem | null {
  if (/^-?\d+:[0-9a-fA-F]{64}$/.test(a)) return null;
  if (!/^[A-Za-z0-9_\-+/]{48}$/.test(a)) return 'format';
  const std = a.replace(/-/g, '+').replace(/_/g, '/');
  let bin: Uint8Array;
  try {
    bin = Uint8Array.from(atob(std), (c) => c.charCodeAt(0));
  } catch {
    return 'format';
  }
  if (bin.length !== 36) return 'format';
  const crc = crc16(bin.slice(0, 34));
  return bin[34] === crc >> 8 && bin[35] === (crc & 0xff) ? null : 'checksum';
}

function solana(a: string): AddressProblem | null {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a)) return 'format';
  return base58(a)?.length === 32 ? null : 'format';
}

/** Why `address` is not a valid address on `network`, or null (unknown networks: null). */
export function addressProblem(network: string, address: string): AddressProblem | null {
  const a = address.trim();
  switch (network) {
    case 'bitcoin':
      return bitcoin(a);
    case 'ethereum':
    case 'bsc':
    case 'polygon':
    case 'arbitrum':
    case 'base':
      return evm(a);
    case 'tron':
      return tron(a);
    case 'ton':
      return ton(a);
    case 'solana':
      return solana(a);
    default:
      return null;
  }
}
