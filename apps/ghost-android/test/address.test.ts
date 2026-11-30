/** Refund address checks per network (lib/address.ts) with known-good public addresses. */
import { describe, expect, it } from 'vitest';
import { addressProblem } from '../src/lib/address';

/** Change one character (keeping the alphabet) to break the checksum. */
const flip = (s: string, i: number, to: string) => s.slice(0, i) + to + s.slice(i + 1);

describe('addressProblem', () => {
  it('bitcoin: bech32, bech32m, P2PKH, P2SH', () => {
    for (const a of [
      'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
      'bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297',
      '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2',
      '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy',
    ])
      expect(addressProblem('bitcoin', a), a).toBeNull();
    expect(addressProblem('bitcoin', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdp')).toBe(
      'checksum',
    );
    expect(addressProblem('bitcoin', '1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN3')).toBe('checksum');
    expect(addressProblem('bitcoin', '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed')).toBe('format');
  });

  it('EVM: EIP-55 checksum when mixed case, plain hex otherwise', () => {
    const ok = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed';
    for (const n of ['ethereum', 'bsc', 'polygon', 'arbitrum', 'base']) {
      expect(addressProblem(n, ok)).toBeNull();
      expect(addressProblem(n, ok.toLowerCase())).toBeNull();
    }
    expect(addressProblem('ethereum', flip(ok, 3, 'A'))).toBe('checksum');
    expect(addressProblem('ethereum', '0x123')).toBe('format');
  });

  it('tron: base58check T…', () => {
    expect(addressProblem('tron', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')).toBeNull();
    expect(addressProblem('tron', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u')).toBe('checksum');
    expect(addressProblem('tron', 'XR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')).toBe('format');
  });

  it('ton: user-friendly with CRC16, or raw', () => {
    expect(addressProblem('ton', 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N')).toBeNull();
    expect(addressProblem('ton', 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2M')).toBe(
      'checksum',
    );
    expect(addressProblem('ton', `0:${'a'.repeat(64)}`)).toBeNull();
    expect(addressProblem('ton', 'EQshort')).toBe('format');
  });

  it('solana: 32 bytes of base58', () => {
    expect(addressProblem('solana', '11111111111111111111111111111111')).toBeNull();
    expect(addressProblem('solana', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')).toBeNull();
    expect(addressProblem('solana', '0OIl11111111111111111111111111111')).toBe('format');
  });

  it('unknown networks are not judged', () => {
    expect(addressProblem('monero', 'anything')).toBeNull();
  });
});
