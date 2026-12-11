import { describe, expect, it } from 'vitest';
import { decryptString, encryptString, sensitiveHashes } from '../src/worker/crypto';

const encodedKey = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
const pepper = 'test-pepper-with-at-least-thirty-two-characters';

describe('sensitive data primitives', () => {
  it('round-trips authenticated encryption without deterministic ciphertext', async () => {
    const first = await encryptString('contato@example.test', encodedKey, 'registration:one:email');
    const second = await encryptString('contato@example.test', encodedKey, 'registration:one:email');
    expect(first).not.toBe(second);
    expect(first.split('.')[1]).not.toBe(second.split('.')[1]);
    expect(first.split('.')[1]).toHaveLength(16);
    expect(first).toMatch(/^v2\./);
    expect(await decryptString(first, encodedKey, 'registration:one:email')).toBe('contato@example.test');
    await expect(decryptString(first, encodedKey, 'registration:two:email')).rejects.toThrow();
    await expect(decryptString(first, encodedKey, 'registration:one:phone')).rejects.toThrow();
  });

  it('keeps read compatibility with legacy v1 ciphertexts', async () => {
    const legacy = await encryptString('legacy', encodedKey);
    expect(await decryptString(legacy, encodedKey, 'ignored-for-v1')).toBe('legacy');
  });

  it('separates contextual HMAC domains while retaining the legacy hash', async () => {
    const document = await sensitiveHashes('document', '11222333000181', pepper);
    const email = await sensitiveHashes('email', '11222333000181', pepper);
    expect(document.legacy).toBe(email.legacy);
    expect(document.contextual).not.toBe(email.contextual);
    expect(document.contextual).toHaveLength(64);
  });

  it('fails closed for an invalid encryption key', async () => {
    await expect(encryptString('sensitive', 'invalid')).rejects.toThrow(/32-byte key/);
  });
});
