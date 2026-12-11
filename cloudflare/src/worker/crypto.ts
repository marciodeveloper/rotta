const encoder = new TextEncoder();
const decoder = new TextDecoder();
let cachedHmac: { secret: string; key: Promise<CryptoKey> } | undefined;
let cachedEncryption: { secret: string; key: Promise<CryptoKey> } | undefined;

const bytesToBase64Url = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const base64UrlToBytes = (value: string): Uint8Array<ArrayBuffer> => {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

const toHex = (buffer: ArrayBuffer): string => [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');

export const sha256 = async (value: string): Promise<string> => toHex(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
export const sha256Bytes = async (value: Uint8Array<ArrayBuffer>): Promise<string> => toHex(await crypto.subtle.digest('SHA-256', value));

const importHmacKey = (pepper: string): Promise<CryptoKey> => {
  if (pepper.length < 32) throw new Error('DATA_HMAC_PEPPER must contain at least 32 characters.');
  if (cachedHmac?.secret !== pepper) {
    cachedHmac = { secret: pepper, key: crypto.subtle.importKey('raw', encoder.encode(pepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) };
  }
  return cachedHmac.key;
};

const hmac = async (value: string, pepper: string): Promise<string> => {
  const signature = await crypto.subtle.sign('HMAC', await importHmacKey(pepper), encoder.encode(value));
  return toHex(signature);
};

export const sensitiveHashes = async (context: string, normalizedValue: string, pepper: string): Promise<{ legacy: string; contextual: string }> => ({
  legacy: await hmac(normalizedValue, pepper),
  contextual: await hmac(`rotta-prelaunch\0${context}\0${normalizedValue}`, pepper),
});

const importEncryptionKey = async (encodedKey: string): Promise<CryptoKey> => {
  const raw = base64UrlToBytes(encodedKey);
  if (raw.byteLength !== 32) throw new Error('DATA_ENCRYPTION_KEY must be a base64url-encoded 32-byte key.');
  if (cachedEncryption?.secret !== encodedKey) {
    cachedEncryption = { secret: encodedKey, key: crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']) };
  }
  return cachedEncryption.key;
};

export const encryptString = async (plaintext: string, encodedKey: string, context?: string): Promise<string> => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const algorithm = { name: 'AES-GCM', iv, additionalData: context ? encoder.encode(`rotta-pre-registration\0${context}`) : undefined };
  const ciphertext = await crypto.subtle.encrypt(algorithm, await importEncryptionKey(encodedKey), encoder.encode(plaintext));
  return `${context ? 'v2' : 'v1'}.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(ciphertext))}`;
};

export const decryptString = async (payload: string, encodedKey: string, context?: string): Promise<string> => {
  const [version, encodedIv, encodedCiphertext] = payload.split('.');
  if (!['v1', 'v2'].includes(version ?? '') || !encodedIv || !encodedCiphertext) throw new Error('Unsupported encrypted payload.');
  if (version === 'v2' && !context) throw new Error('Encrypted payload context is required.');
  const algorithm = { name: 'AES-GCM', iv: base64UrlToBytes(encodedIv), additionalData: version === 'v2' ? encoder.encode(`rotta-pre-registration\0${context}`) : undefined };
  const plaintext = await crypto.subtle.decrypt(
    algorithm,
    await importEncryptionKey(encodedKey),
    base64UrlToBytes(encodedCiphertext),
  );
  return decoder.decode(plaintext);
};

export const randomToken = (): string => bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
