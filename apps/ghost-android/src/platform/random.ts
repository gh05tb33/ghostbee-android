/** CSPRNG: expo-crypto getRandomBytes (java.security.SecureRandom on Android). */
import { getRandomBytes } from 'expo-crypto';

export const randomBytes = (n: number): Uint8Array => getRandomBytes(n);
