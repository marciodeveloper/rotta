import { describe, expect, it } from 'vitest';
import { handleAdminMediaList, handleCreateMediaSession, handleMediaUpload, inspectImage, readMediaBody, resolveMediaAttachment } from '../src/worker/media';
import type { Env } from '../src/worker/types';

const decode = (value: string): Uint8Array<ArrayBuffer> => {
  const binary = atob(value); const buffer = new ArrayBuffer(binary.length); const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

const png = decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=');
const unavailableEnv = {
  MEDIA_UPLOAD_ENABLED: 'false', COLLECTION_ENABLED: 'false', APP_ORIGIN: 'https://example.test', DATA_HMAC_PEPPER: '',
  DB: new Proxy({}, { get: () => { throw new Error('D1 must not be touched while media is disabled.'); } }) as D1Database,
} as Env;

describe('private media security', () => {
  it('recognizes image bytes instead of trusting the declared MIME type', () => {
    expect(inspectImage(png)).toEqual({ contentType: 'image/png', extension: 'png' });
    expect(inspectImage(new TextEncoder().encode('<script>alert(1)</script>'))).toBeNull();
  });

  it('rejects metadata-bearing or structurally modified files', () => {
    const modified = png.slice();
    const idat = new TextEncoder().encode('IDAT');
    const index = modified.findIndex((_, offset) => modified.slice(offset, offset + 4).every((value, part) => value === idat[part]));
    modified.set(new TextEncoder().encode('tEXt'), index);
    expect(inspectImage(modified)).toBeNull();
  });

  it('fails closed before touching D1 or R2 when the feature is disabled', async () => {
    const headers = { Origin: 'https://example.test', 'Sec-Fetch-Site': 'same-origin' };
    expect((await handleCreateMediaSession(new Request('https://example.test/api/media/session', { method: 'POST', headers }), unavailableEnv)).status).toBe(503);
    expect((await handleMediaUpload(new Request('https://example.test/api/media/uploads?kind=logo&position=0', { method: 'PUT', headers, body: png }), unavailableEnv)).status).toBe(503);
  });

  it('rejects declared and streamed payloads above 5 MB', async () => {
    const declared = await readMediaBody(new Request('https://example.test/upload', { method: 'PUT', headers: { 'Content-Length': String(5 * 1024 * 1024 + 1) }, body: 'x' }));
    expect(declared).toBeInstanceOf(Response);
    expect((declared as Response).status).toBe(413);
    const oversized = new Uint8Array(5 * 1024 * 1024 + 1);
    const streamed = await readMediaBody(new Request('https://example.test/upload', { method: 'PUT', body: oversized }));
    expect(streamed).toBeInstanceOf(Response);
    expect((streamed as Response).status).toBe(413);
  });

  it('authorizes admin media metadata before checking storage', async () => {
    const response = await handleAdminMediaList(new Request('https://example.test/api/admin/pre-registrations/11111111-1111-4111-8111-111111111111/media'), unavailableEnv, '11111111-1111-4111-8111-111111111111');
    expect(response.status).toBe(503);
  });

  it('does not require migration 0006 when media is disabled', async () => {
    const protectedEnv = {
      ...unavailableEnv, STAGING_AUTH_ENABLED: 'true', STAGING_AUTH_USERNAME: 'rotta-hml', STAGING_AUTH_PASSWORD: 'test-password', ADMIN_AUTH_MODE: 'staging_basic',
    };
    const authorization = `Basic ${btoa('rotta-hml:test-password')}`;
    const list = await handleAdminMediaList(new Request('https://example.test/api/admin/pre-registrations/11111111-1111-4111-8111-111111111111/media', {
      headers: { Authorization: authorization },
    }), protectedEnv, '11111111-1111-4111-8111-111111111111');
    expect(list.status).toBe(200);
    expect(await list.json()).toEqual({ data: [] });
    const statements = await resolveMediaAttachment(new Request('https://example.test/api/pre-registrations', { headers: { Cookie: 'rotta_media_session=not-used' } }), protectedEnv, crypto.randomUUID());
    expect(statements).toEqual([]);
  });
});
