import { z } from 'zod';

const B64url = z
  .string()
  .max(16_384)
  .regex(/^[A-Za-z0-9_-]*$/, 'base64url');
const CredentialId = z
  .string()
  .min(16)
  .max(1400)
  .regex(/^[A-Za-z0-9_-]+$/, 'base64url');

/* ------------------------------------------------------------------ results (browser → server) */

export const PasskeyAssertion = z.object({
  id: CredentialId,
  rawId: CredentialId,
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: B64url,
    authenticatorData: B64url,
    signature: B64url,
    userHandle: B64url.nullish(),
  }),
});
export type PasskeyAssertion = z.infer<typeof PasskeyAssertion>;

export const PasskeyAttestation = z.object({
  id: CredentialId,
  rawId: CredentialId,
  type: z.literal('public-key'),
  response: z.object({
    clientDataJSON: B64url,
    attestationObject: B64url,
    transports: z.array(z.string().max(20)).max(8).optional(),
  }),
});
export type PasskeyAttestation = z.infer<typeof PasskeyAttestation>;
