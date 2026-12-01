/**
 * Drawing on the person's own computer: Unsloth Studio (or any server with the
 * OpenAI images API) on the same Wi-Fi, e.g. http://192.168.1.20:8888.
 */
import { File } from 'expo-file-system';

import { CloudflareError } from './cloudflare';
import { multipartBody } from './multipart';
import { fetchWithTimeout } from './text';

/** Fallback image model name when the server lists none. */
export const LOCAL_MODEL = 'unsloth/Qwen-Image-2.1-Turbo-GGUF';

/** Picks the image model from the server's list: Qwen-Image first, then any other image model. */
export function pickImageModel(ids: string[]): string | undefined {
  // The list holds every model Unsloth knows, not only the loaded one: prefer the small GGUF
  // builds that fit an 8 GB card (FP8 / full versions fail or try to load something huge).
  const qwen = ids.filter((m) => /qwen-image/i.test(m) && !/edit/i.test(m));
  return (
    qwen.find((m) => /turbo/i.test(m) && /gguf/i.test(m)) ??
    qwen.find((m) => /gguf/i.test(m)) ??
    ids.find((m) => /gguf/i.test(m) && /image|flux/i.test(m))
  );
}

const modelOf = new Map<string, string>();
async function imageModel(base: string, key: string): Promise<string> {
  const known = modelOf.get(base);
  if (known) return known;
  let ids: string[] = [];
  try {
    const r = await call(base, key, '/v1/models', { method: 'GET' });
    ids = (Array.isArray(r?.data) ? r.data : []).map((m: any) => String(m?.id ?? '')).filter(Boolean);
  } catch {
    ids = [];
  }
  const m = pickImageModel(ids) ?? LOCAL_MODEL;
  modelOf.set(base, m);
  return m;
}

/** Without reference pictures the "image 0 / image 1" instructions only confuse the model. */
export function dropRefText(prompt: string): string {
  return prompt
    .replace(/Draw in the art style of image \d+ \([^)]*\)[,.]?\s*/gi, '')
    .replace(/image \d+ is [^:]+: keep exactly the same face, hairstyle and clothing[,.]?\s*/gi, '')
    .trim();
}
const TIMEOUT = 300_000;

/** "192.168.1.20:8888" → "http://192.168.1.20:8888" (no trailing slash, no /v1). */
export function normalizeBase(url: string): string {
  let u = url.trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
  if (u && !/^https?:\/\//i.test(u)) u = `http://${u}`;
  return u;
}

// Servers that answered "no such endpoint" for pictures with references: draw from text only.
const noEdits = new Set<string>();

async function call(base: string, key: string, path: string, init: RequestInit): Promise<any> {
  let res: Response;
  let text: string;
  try {
    ({ res, body: text } = await fetchWithTimeout(
      `${base}${path}`,
      { ...init, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(init.headers ?? {}) } },
      TIMEOUT,
      (r) => r.text(),
    ));
  } catch (e) {
    // Not reachable: computer off, other Wi-Fi, wrong address. No point retrying many times.
    throw new CloudflareError(
      `Bilgisayara ulaşılamadı (${(e as Error).message}). Bilgisayar açık mı, Unsloth çalışıyor mu, telefon aynı Wi-Fi'da mı?`,
      'auth',
    );
  }
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (res.ok) return body;
  const message = String(body?.error?.message ?? body?.detail ?? body?.message ?? text.slice(0, 200) ?? '') || `HTTP ${res.status}`;
  if (res.status === 401 || res.status === 403) throw new CloudflareError(`Bilgisayardaki Unsloth anahtarı kabul etmedi: ${message}`, 'auth');
  if (res.status === 404 || res.status === 405) throw new CloudflareError(`Bu adres yok: ${path} (${message})`, 'other');
  if (res.status === 429 || res.status === 503) throw new CloudflareError(`Bilgisayar meşgul: ${message}`, 'busy');
  if (/no (image )?model|not loaded|load a model/i.test(message)) {
    throw new CloudflareError(
      `Unsloth'ta resim modeli yüklü değil. Görseller sayfasında FLUX.2 klein modelini yükleyin ya da API ayarlarında “Görüntü modelini isteğe göre değiştir”i açın. (${message})`,
      'auth',
    );
  }
  if (res.status >= 500) throw new CloudflareError(`Bilgisayardaki Unsloth hata verdi: ${message}`, 'other');
  throw new CloudflareError(`Unsloth: ${message}`, 'other');
}

function imageOf(r: any): string {
  const image = r?.data?.[0]?.b64_json;
  if (typeof image !== 'string' || image.length < 100) throw new CloudflareError('Bilgisayar resim döndürmedi.', 'other');
  return image;
}

/** Draws one picture on the computer; returns base64 (PNG or JPEG). */
export async function drawLocal(
  baseUrl: string,
  key: string,
  prompt: string,
  refs: string[],
  size: { width: number; height: number },
  seed?: number,
): Promise<string> {
  const base = normalizeBase(baseUrl);
  const sz = `${size.width}x${size.height}`;
  const model = await imageModel(base, key);
  if (refs.length && !noEdits.has(base)) {
    // OpenAI's edits form: the reference pictures go as image[] parts.
    const fields: [string, string][] = [
      ['model', model],
      ['prompt', prompt],
      ['size', sz],
      ['response_format', 'b64_json'],
      ['n', '1'],
    ];
    if (seed !== undefined) fields.push(['seed', String(seed)]);
    const files = await Promise.all(
      refs.slice(0, 4).map(async (uri, k) => ({ name: 'image[]', filename: `ref${k}.jpg`, data: await new File(uri).bytes() })),
    );
    const { body, contentType } = multipartBody(fields, files);
    try {
      return imageOf(
        await call(base, key, '/v1/images/edits', { method: 'POST', body: body as unknown as BodyInit, headers: { 'Content-Type': contentType } }),
      );
    } catch (e) {
      if (!(e instanceof CloudflareError) || !/^Bu adres yok/.test(e.message)) throw e;
      noEdits.add(base);
    }
  }
  const json: Record<string, unknown> = { model, prompt: refs.length ? dropRefText(prompt) : prompt, size: sz, response_format: 'b64_json', n: 1 };
  if (seed !== undefined) json.seed = seed;
  const big = size.width * size.height > 1024 * 1024;
  if (big && tooBig.has(base)) json.size = smaller(size);
  try {
    return imageOf(
      await call(base, key, '/v1/images/generations', { method: 'POST', body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } }),
    );
  } catch (e) {
    // A size the server refuses fails at once: remember it and draw at most 1024 on the long side.
    if (!big || json.size !== sz || !(e instanceof CloudflareError) || !/generation failed|size|resolution/i.test(e.message)) throw e;
    tooBig.add(base);
    json.size = smaller(size);
    return imageOf(
      await call(base, key, '/v1/images/generations', { method: 'POST', body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } }),
    );
  }
}

/** Servers that refused a picture bigger than one megapixel. */
const tooBig = new Set<string>();

/** The same shape with the long side 1024 (multiples of 16). */
export function smaller(size: { width: number; height: number }): string {
  const k = 1024 / Math.max(size.width, size.height);
  const r = (x: number) => Math.round((x * k) / 16) * 16;
  return `${r(size.width)}x${r(size.height)}`;
}

/** Quick check from the settings screen: is the server there and does it accept the key? */
export async function testLocal(baseUrl: string, key: string): Promise<string> {
  const base = normalizeBase(baseUrl);
  modelOf.delete(base);
  const r = await call(base, key, '/v1/models', { method: 'GET' });
  const ids: string[] = (Array.isArray(r?.data) ? r.data : []).map((m: any) => String(m?.id ?? '')).filter(Boolean);
  const m = pickImageModel(ids);
  return m ? `Bağlandı. Çizimde kullanılacak model: ${m}` : `Bağlandı, ama listede resim modeli görünmüyor (${ids.length} model). Unsloth'ta Qwen-Image modelini yükleyin.`;
}
