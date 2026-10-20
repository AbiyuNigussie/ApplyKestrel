import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { readApiConfig } from './config.js';

@Injectable()
export class CandidateCryptoService {
  private key(): Buffer {
    const encoded = readApiConfig().CANDIDATE_ENCRYPTION_KEY;
    const key = encoded ? Buffer.from(encoded, 'base64') : Buffer.alloc(0);
    if (key.length !== 32) {
      throw new ServiceUnavailableException('CANDIDATE_ENCRYPTION_KEY must be a base64-encoded 32-byte key');
    }
    return key;
  }

  encrypt(value: unknown): Uint8Array<ArrayBuffer> {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Uint8Array.from(Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), ciphertext]));
  }

  decrypt(envelope: Uint8Array): unknown {
    const bytes = Buffer.from(envelope);
    if (bytes.length < 30 || bytes[0] !== 1) throw new Error('Unsupported encrypted profile format');
    const decipher = createDecipheriv('aes-256-gcm', this.key(), bytes.subarray(1, 13));
    decipher.setAuthTag(bytes.subarray(13, 29));
    const plaintext = Buffer.concat([decipher.update(bytes.subarray(29)), decipher.final()]).toString('utf8');
    const value: unknown = JSON.parse(plaintext);
    return value;
  }
}
