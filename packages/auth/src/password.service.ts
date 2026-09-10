import {
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';

import { Injectable } from '@nestjs/common';

const keyLength = 64;

function deriveKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(
      password,
      salt,
      keyLength,
      { N: 16_384, r: 8, p: 1 },
      (error, derivedKey) => {
        if (error) reject(error);
        else resolve(Buffer.from(derivedKey));
      },
    );
  });
}

@Injectable()
export class PasswordService {
  async hash(password: string): Promise<string> {
    const salt = randomBytes(16).toString('base64url');
    const key = await deriveKey(password, salt);
    return `scrypt$${salt}$${key.toString('base64url')}`;
  }

  async verify(password: string, serializedHash: string): Promise<boolean> {
    const [algorithm, salt, expected] = serializedHash.split('$');
    if (algorithm !== 'scrypt' || !salt || !expected) return false;

    const actual = await deriveKey(password, salt);
    const expectedBuffer = Buffer.from(expected, 'base64url');
    return (
      expectedBuffer.length === actual.length &&
      timingSafeEqual(expectedBuffer, actual)
    );
  }
}
