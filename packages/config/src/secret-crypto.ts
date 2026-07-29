import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const algorithm = 'aes-256-gcm';

export function encryptSecret(plainText: string, encodedKey: string) {
  const key = Buffer.from(encodedKey, 'base64');
  if (key.byteLength !== 32) {
    throw new Error('Encryption key must be 32 bytes encoded as base64.');
  }
  const initializationVector = randomBytes(12);
  const cipher = createCipheriv(algorithm, key, initializationVector);
  const encrypted = Buffer.concat([
    cipher.update(plainText, 'utf8'),
    cipher.final(),
  ]);
  return [
    'v1',
    initializationVector.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    encrypted.toString('base64url'),
  ].join('.');
}

export function decryptSecret(serialized: string, encodedKey: string) {
  const [version, encodedIv, encodedTag, encodedPayload] =
    serialized.split('.');
  const key = Buffer.from(encodedKey, 'base64');
  if (
    version !== 'v1' ||
    key.byteLength !== 32 ||
    !encodedIv ||
    !encodedTag ||
    !encodedPayload
  ) {
    throw new Error('Invalid encrypted secret.');
  }
  const decipher = createDecipheriv(
    algorithm,
    key,
    Buffer.from(encodedIv, 'base64url'),
  );
  decipher.setAuthTag(Buffer.from(encodedTag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(encodedPayload, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
