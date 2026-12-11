import { authorizeAdmin } from './admin';
import { randomToken, sensitiveHashes, sha256, sha256Bytes } from './crypto';
import type { Env } from './types';

const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
const json = (body: unknown, status = 200, headers?: HeadersInit): Response => new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 40_000_000;
const SESSION_COOKIE = 'rotta_media_session';
const MEDIA_KINDS = new Set(['logo', 'cover', 'gallery']);

interface MediaSessionRow { id: string }
interface MediaRow { id: string; object_key: string; kind: string; position: number; content_type: string; byte_size: number; sha256: string; created_at: string }

const hasTrustedWriteOrigin = (request: Request, env: Env): boolean => {
  const origin = request.headers.get('Origin');
  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (!origin || fetchSite === 'cross-site') return false;
  try { return new URL(origin).origin === new URL(env.APP_ORIGIN).origin; } catch { return false; }
};

const featureGate = (env: Env): Response | null => {
  if (env.MEDIA_UPLOAD_ENABLED !== 'true') return json({ message: 'Upload de imagens indisponível.' }, 503);
  if (env.COLLECTION_ENABLED !== 'true' || !env.MEDIA_BUCKET || !env.DATA_HMAC_PEPPER) return json({ message: 'Upload de imagens indisponível.' }, 503);
  return null;
};

const cookieValue = (request: Request): string => {
  const cookies = request.headers.get('Cookie') ?? '';
  for (const part of cookies.split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === SESSION_COOKIE) return decodeURIComponent(value.join('='));
  }
  return '';
};

const sessionFor = async (request: Request, env: Env): Promise<MediaSessionRow | null> => {
  const token = cookieValue(request);
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return env.DB.prepare("SELECT id FROM media_upload_sessions WHERE token_hash = ?1 AND status = 'active' AND expires_at > CURRENT_TIMESTAMP LIMIT 1")
    .bind(await sha256(token)).first<MediaSessionRow>();
};

const consumeMediaRateLimit = async (request: Request, env: Env, route: string, limit: number, minutes: number): Promise<boolean> => {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  const key = (await sensitiveHashes('ip-address', ip, env.DATA_HMAC_PEPPER)).contextual;
  const bucket = Math.floor(Date.now() / (minutes * 60_000));
  const result = await env.DB.prepare(`INSERT INTO rate_limits (key_hash, route, bucket, request_count, expires_at) VALUES (?1,?2,?3,1,datetime(CURRENT_TIMESTAMP,?4)) ON CONFLICT(key_hash,route,bucket) DO UPDATE SET request_count = request_count + 1 RETURNING request_count`)
    .bind(key, route, bucket, `+${minutes + 1} minutes`).first<{ request_count: number }>();
  return Boolean(result && result.request_count <= limit);
};

export const readMediaBody = async (request: Request): Promise<Uint8Array<ArrayBuffer> | Response> => {
  const declared = Number(request.headers.get('Content-Length') ?? 0);
  if (declared > MAX_MEDIA_BYTES) return json({ message: 'Cada imagem pode ter no máximo 5 MB.' }, 413);
  if (!request.body) return json({ message: 'Arquivo de imagem ausente.' }, 400);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_MEDIA_BYTES) {
      await reader.cancel();
      return json({ message: 'Cada imagem pode ter no máximo 5 MB.' }, 413);
    }
    chunks.push(value);
  }
  if (total < 16) return json({ message: 'O arquivo não contém uma imagem válida.' }, 422);
  const bytes = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
};

const validDimensions = (width: number, height: number): boolean => width > 0 && height > 0 && width <= 12_000 && height <= 12_000 && width * height <= MAX_IMAGE_PIXELS;
const ascii = (bytes: Uint8Array, offset: number, length: number): string => String.fromCharCode(...bytes.slice(offset, offset + length));
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, value) => {
  let entry = value;
  for (let bit = 0; bit < 8; bit += 1) entry = (entry >>> 1) ^ ((entry & 1) ? 0xedb88320 : 0);
  return entry >>> 0;
});
const crc32 = (bytes: Uint8Array, start: number, end: number): number => {
  let crc = 0xffffffff;
  for (let index = start; index < end; index += 1) crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ (bytes[index] ?? 0)) & 0xff] ?? 0);
  return (crc ^ 0xffffffff) >>> 0;
};

const validatePng = (bytes: Uint8Array): boolean => {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 45 || !signature.every((value, index) => bytes[index] === value)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const forbidden = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
  let offset = 8; let first = true; let imageData = false;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = ascii(bytes, offset + 4, 4);
    const end = offset + 12 + length;
    if (end > bytes.length || forbidden.has(type)) return false;
    if (crc32(bytes, offset + 4, offset + 8 + length) !== view.getUint32(offset + 8 + length)) return false;
    if (first) {
      if (type !== 'IHDR' || length !== 13 || !validDimensions(view.getUint32(offset + 8), view.getUint32(offset + 12))) return false;
      first = false;
    }
    if (type === 'IDAT' && length > 0) imageData = true;
    if (type === 'IEND') return length === 0 && imageData && end === bytes.length;
    offset = end;
  }
  return false;
};

const validateJpeg = (bytes: Uint8Array): boolean => {
  if (bytes.length < 32 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sofMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let dimensions = false; let offset = 2;
  while (offset < bytes.length - 2) {
    if (bytes[offset] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset += 1;
    const marker = bytes[offset++] ?? 0;
    if (marker === 0xd9) break;
    if (marker === 0xda) return dimensions;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) return false;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > bytes.length) return false;
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) return false;
    if (sofMarkers.has(marker)) {
      if (length < 8 || !validDimensions(view.getUint16(offset + 3), view.getUint16(offset + 5))) return false;
      dimensions = true;
    }
    offset += length;
  }
  return dimensions;
};

const validateWebp = (bytes: Uint8Array): boolean => {
  if (bytes.length < 20 || ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(4, true) + 8 !== bytes.length) return false;
  let offset = 12; let image = false;
  while (offset + 8 <= bytes.length) {
    const type = ascii(bytes, offset, 4);
    const length = view.getUint32(offset + 4, true);
    const start = offset + 8; const end = start + length;
    if (end > bytes.length || type === 'EXIF' || type === 'XMP ') return false;
    if (type === 'VP8X') {
      if (length < 10 || ((bytes[start] ?? 0) & 0x0c) !== 0) return false;
      const width = 1 + (bytes[start + 4] ?? 0) + ((bytes[start + 5] ?? 0) << 8) + ((bytes[start + 6] ?? 0) << 16);
      const height = 1 + (bytes[start + 7] ?? 0) + ((bytes[start + 8] ?? 0) << 8) + ((bytes[start + 9] ?? 0) << 16);
      if (!validDimensions(width, height)) return false;
      image = true;
    } else if (type === 'VP8L') {
      if (length < 5 || bytes[start] !== 0x2f) return false;
      const packed = view.getUint32(start + 1, true);
      if (!validDimensions((packed & 0x3fff) + 1, ((packed >> 14) & 0x3fff) + 1)) return false;
      image = true;
    } else if (type === 'VP8 ') {
      if (length < 10 || bytes[start + 3] !== 0x9d || bytes[start + 4] !== 0x01 || bytes[start + 5] !== 0x2a) return false;
      if (!validDimensions(view.getUint16(start + 6, true) & 0x3fff, view.getUint16(start + 8, true) & 0x3fff)) return false;
      image = true;
    }
    offset = end + (length % 2);
  }
  return image && offset === bytes.length;
};

export const inspectImage = (bytes: Uint8Array): { contentType: 'image/jpeg' | 'image/png' | 'image/webp'; extension: 'jpg' | 'png' | 'webp' } | null => {
  if (validateJpeg(bytes)) return { contentType: 'image/jpeg', extension: 'jpg' };
  if (validatePng(bytes)) return { contentType: 'image/png', extension: 'png' };
  if (validateWebp(bytes)) return { contentType: 'image/webp', extension: 'webp' };
  return null;
};

export const handleCreateMediaSession = async (request: Request, env: Env): Promise<Response> => {
  const gate = featureGate(env); if (gate) return gate;
  if (!hasTrustedWriteOrigin(request, env)) return json({ message: 'Origem da requisição não permitida.' }, 403);
  if (!await consumeMediaRateLimit(request, env, 'media-session', 3, 60)) return json({ message: 'Tente novamente mais tarde.' }, 429);
  const notice = await env.DB.prepare("SELECT id FROM privacy_notices WHERE is_current = 1 AND status = 'published' LIMIT 1").first();
  if (!notice || !env.TURNSTILE_SITE_KEY || !env.TURNSTILE_SECRET_KEY) return json({ message: 'Upload de imagens indisponível.' }, 503);
  const id = crypto.randomUUID(); const token = randomToken();
  await env.DB.prepare("INSERT INTO media_upload_sessions (id, token_hash, expires_at) VALUES (?1,?2,datetime(CURRENT_TIMESTAMP,'+1 hour'))")
    .bind(id, await sha256(token)).run();
  const secure = new URL(env.APP_ORIGIN).protocol === 'https:' ? '; Secure' : '';
  return json({ message: 'Sessão de imagens criada.' }, 201, { 'Set-Cookie': `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600${secure}` });
};

export const handleMediaUpload = async (request: Request, env: Env): Promise<Response> => {
  const gate = featureGate(env); if (gate) return gate;
  if (!hasTrustedWriteOrigin(request, env)) return json({ message: 'Origem da requisição não permitida.' }, 403);
  if (!await consumeMediaRateLimit(request, env, 'media-upload', 12, 60)) return json({ message: 'Limite de uploads atingido. Tente novamente mais tarde.' }, 429);
  const session = await sessionFor(request, env); if (!session) return json({ message: 'Sessão de upload inválida ou expirada.' }, 401);
  const url = new URL(request.url); const kind = url.searchParams.get('kind') ?? ''; const position = Number(url.searchParams.get('position') ?? 0);
  if (!MEDIA_KINDS.has(kind) || !Number.isInteger(position) || position < 0 || position > 5 || (kind !== 'gallery' && position !== 0)) return json({ message: 'Destino de imagem inválido.' }, 422);
  const bytes = await readMediaBody(request); if (bytes instanceof Response) return bytes;
  const inspected = inspectImage(bytes); if (!inspected) return json({ message: 'Use uma imagem JPEG, PNG ou WebP válida e sem metadados EXIF/XMP.' }, 422);
  const id = crypto.randomUUID(); const objectKey = `pending/${session.id}/${crypto.randomUUID()}.${inspected.extension}`; const digest = await sha256Bytes(bytes);
  await env.MEDIA_BUCKET!.put(objectKey, bytes, { httpMetadata: { contentType: inspected.contentType }, customMetadata: { sha256: digest } });
  const previous = await env.DB.prepare("SELECT id, object_key FROM pre_registration_media WHERE upload_session_id = ?1 AND kind = ?2 AND position = ?3 AND status = 'pending' LIMIT 1")
    .bind(session.id, kind, position).first<{ id: string; object_key: string }>();
  try {
    const statements: D1PreparedStatement[] = [];
    if (previous) statements.push(env.DB.prepare("UPDATE pre_registration_media SET status = 'deleted', updated_at = CURRENT_TIMESTAMP WHERE id = ?1 AND status = 'pending'").bind(previous.id));
    statements.push(env.DB.prepare("INSERT INTO pre_registration_media (id, upload_session_id, kind, position, object_key, content_type, byte_size, sha256) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)")
      .bind(id, session.id, kind, position, objectKey, inspected.contentType, bytes.byteLength, digest));
    await env.DB.batch(statements);
  } catch (error) {
    await env.MEDIA_BUCKET!.delete(objectKey);
    throw error;
  }
  if (previous) await env.MEDIA_BUCKET!.delete(previous.object_key).catch(() => undefined);
  return json({ data: { id, kind, position, content_type: inspected.contentType, byte_size: bytes.byteLength } }, 201);
};

export const handleMediaDelete = async (request: Request, env: Env, id: string): Promise<Response> => {
  const gate = featureGate(env); if (gate) return gate;
  if (!hasTrustedWriteOrigin(request, env)) return json({ message: 'Origem da requisição não permitida.' }, 403);
  const session = await sessionFor(request, env); if (!session) return json({ message: 'Sessão de upload inválida ou expirada.' }, 401);
  const row = await env.DB.prepare("SELECT id, object_key FROM pre_registration_media WHERE id = ?1 AND upload_session_id = ?2 AND status = 'pending' LIMIT 1")
    .bind(id, session.id).first<{ id: string; object_key: string }>();
  if (!row) return json({ message: 'Imagem não encontrada.' }, 404);
  await env.MEDIA_BUCKET!.delete(row.object_key);
  await env.DB.prepare("UPDATE pre_registration_media SET status = 'deleted', updated_at = CURRENT_TIMESTAMP WHERE id = ?1").bind(row.id).run();
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
};

export const resolveMediaAttachment = async (request: Request, env: Env, registrationId: string): Promise<D1PreparedStatement[] | Response> => {
  if (env.MEDIA_UPLOAD_ENABLED !== 'true' || !cookieValue(request)) return [];
  if (!env.MEDIA_BUCKET) return json({ message: 'Não foi possível associar as imagens agora.' }, 503);
  const session = await sessionFor(request, env);
  if (!session) return json({ message: 'A sessão das imagens expirou. Remova e envie as imagens novamente.' }, 409);
  return [
    env.DB.prepare("UPDATE pre_registration_media SET pre_registration_id = ?1, status = 'attached', updated_at = CURRENT_TIMESTAMP WHERE upload_session_id = ?2 AND status = 'pending'").bind(registrationId, session.id),
    env.DB.prepare("UPDATE media_upload_sessions SET status = 'attached', updated_at = CURRENT_TIMESTAMP WHERE id = ?1 AND status = 'active'").bind(session.id),
  ];
};

export const handleAdminMediaList = async (request: Request, env: Env, registrationId: string): Promise<Response> => {
  const principal = await authorizeAdmin(request, env); if (principal instanceof Response) return principal;
  if (env.MEDIA_UPLOAD_ENABLED !== 'true' || !env.MEDIA_BUCKET) return json({ data: [] });
  const result = await env.DB.prepare("SELECT id, kind, position, content_type, byte_size, sha256, created_at FROM pre_registration_media WHERE pre_registration_id = ?1 AND status = 'attached' ORDER BY CASE kind WHEN 'logo' THEN 0 WHEN 'cover' THEN 1 ELSE 2 END, position")
    .bind(registrationId).all<Omit<MediaRow, 'object_key'>>();
  return json({ data: result.results });
};

export const handleAdminMediaObject = async (request: Request, env: Env, registrationId: string, mediaId: string): Promise<Response> => {
  const principal = await authorizeAdmin(request, env); if (principal instanceof Response) return principal;
  if (env.MEDIA_UPLOAD_ENABLED !== 'true' || !env.MEDIA_BUCKET) return json({ message: 'Imagem não encontrada.' }, 404);
  const row = await env.DB.prepare("SELECT object_key, content_type FROM pre_registration_media WHERE id = ?1 AND pre_registration_id = ?2 AND status = 'attached' LIMIT 1")
    .bind(mediaId, registrationId).first<{ object_key: string; content_type: string }>();
  if (!row) return json({ message: 'Imagem não encontrada.' }, 404);
  const object = await env.MEDIA_BUCKET.get(row.object_key); if (!object) return json({ message: 'Imagem não encontrada.' }, 404);
  return new Response(object.body, { headers: { 'Content-Type': row.content_type, 'Content-Length': String(object.size), 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline', 'X-Content-Type-Options': 'nosniff' } });
};

export const cleanupOrphanedMedia = async (env: Env): Promise<void> => {
  if (!env.MEDIA_BUCKET) return;
  const rows = await env.DB.prepare("SELECT m.id, m.object_key FROM pre_registration_media m JOIN media_upload_sessions s ON s.id = m.upload_session_id WHERE m.status = 'deleted' OR (m.status = 'pending' AND s.expires_at < CURRENT_TIMESTAMP) LIMIT 10").all<{ id: string; object_key: string }>();
  for (const row of rows.results) {
    await env.MEDIA_BUCKET.delete(row.object_key);
    await env.DB.prepare('DELETE FROM pre_registration_media WHERE id = ?1').bind(row.id).run();
  }
  await env.DB.prepare("UPDATE media_upload_sessions SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE status = 'active' AND expires_at < CURRENT_TIMESTAMP").run();
};
