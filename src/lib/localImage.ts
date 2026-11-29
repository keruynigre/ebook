/**
 * Drawing on the person's own computer: Unsloth Studio (or any server with the
 * OpenAI images API) on the same Wi-Fi, e.g. http://192.168.1.20:8888.
 */
import { File, Paths } from 'expo-file-system';

import { comfyOutput, comfyWorkflow, pickCheckpoint } from './comfyCore';

import { CloudflareError } from './cloudflare';
import { multipartBody } from './multipart';
import { fetchWithTimeout } from './text';

/** The model Unsloth shows in its example; with "switch model on request" on, Unsloth loads it by itself. */
export const LOCAL_MODEL = 'unsloth/FLUX.2-klein-4B-GGUF';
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
  // ComfyUI (Illustrious-XL and other SDXL models): its own API, text only.
  if (await isComfy(base)) return drawComfy(base, prompt, size, seed);
  const sz = `${size.width}x${size.height}`;
  if (refs.length && !noEdits.has(base)) {
    // OpenAI's edits form: the reference pictures go as image[] parts.
    const fields: [string, string][] = [
      ['model', LOCAL_MODEL],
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
  const json: Record<string, unknown> = { model: LOCAL_MODEL, prompt, size: sz, response_format: 'b64_json', n: 1 };
  if (seed !== undefined) json.seed = seed;
  return imageOf(
    await call(base, key, '/v1/images/generations', { method: 'POST', body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } }),
  );
}

/** Quick check from the settings screen: is the server there and does it accept the key? */
export async function testLocal(baseUrl: string, key: string): Promise<string> {
  const base = normalizeBase(baseUrl);
  comfyBases.delete(base);
  if (await isComfy(base)) {
    const ckpt = await comfyCheckpoint(base, true);
    return ckpt ? `Bağlandı: ComfyUI. Çizimde kullanılacak model: ${ckpt}` : 'Bağlandı: ComfyUI, ama models/checkpoints klasöründe model yok.';
  }
  const r = await call(base, key, '/v1/models', { method: 'GET' });
  const n = Array.isArray(r?.data) ? r.data.length : 0;
  return n ? `Bağlandı. Unsloth'ta ${n} model görünüyor.` : 'Bağlandı.';
}

// ---- ComfyUI -------------------------------------------------------------------------

/** Address → whether it is ComfyUI (checked once per address). */
const comfyBases = new Map<string, boolean>();
const comfyCkpt = new Map<string, string>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function isComfy(base: string): Promise<boolean> {
  const known = comfyBases.get(base);
  if (known !== undefined) return known;
  let yes = false;
  try {
    const { res, body } = await fetchWithTimeout(`${base}/system_stats`, {}, 8_000, (r) => r.text());
    yes = res.ok && /comfyui|"devices"/i.test(body);
  } catch {
    // Not reachable now: decide on the next try.
    return false;
  }
  comfyBases.set(base, yes);
  return yes;
}

async function comfyJson(base: string, path: string, init: RequestInit = {}, ms = 30_000): Promise<any> {
  let res: Response;
  let text: string;
  try {
    ({ res, body: text } = await fetchWithTimeout(`${base}${path}`, init, ms, (r) => r.text()));
  } catch (e) {
    throw new CloudflareError(
      `Bilgisayara ulaşılamadı (${(e as Error).message}). Bilgisayar açık mı, ComfyUI “--listen 0.0.0.0” ile çalışıyor mu, telefon aynı Wi-Fi'da mı, IP değişti mi?`,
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
  const nodeErr = body?.node_errors ? Object.values(body.node_errors as Record<string, any>)[0]?.errors?.[0]?.message : '';
  const message = String(nodeErr || body?.error?.message || text.slice(0, 200) || `HTTP ${res.status}`);
  throw new CloudflareError(`ComfyUI hata verdi: ${message}`, res.status >= 500 ? 'busy' : 'other');
}

async function comfyCheckpoint(base: string, fresh = false): Promise<string | undefined> {
  if (!fresh && comfyCkpt.has(base)) return comfyCkpt.get(base);
  let names: string[] = [];
  try {
    const r = await comfyJson(base, '/models/checkpoints');
    if (Array.isArray(r)) names = r.filter((x) => typeof x === 'string');
  } catch {
    names = [];
  }
  if (!names.length) {
    const r = await comfyJson(base, '/object_info/CheckpointLoaderSimple');
    const list = r?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0];
    if (Array.isArray(list)) names = list.filter((x: unknown) => typeof x === 'string');
  }
  const ckpt = pickCheckpoint(names);
  if (ckpt) comfyCkpt.set(base, ckpt);
  return ckpt;
}

async function drawComfy(base: string, prompt: string, size: { width: number; height: number }, seed?: number): Promise<string> {
  const ckpt = await comfyCheckpoint(base);
  if (!ckpt) throw new CloudflareError('ComfyUI’da model yok: Illustrious-XL dosyasını ComfyUI/models/checkpoints klasörüne koyun.', 'auth');
  const s = seed ?? Math.floor(Math.random() * 2_147_483_647);
  const queued = await comfyJson(base, '/prompt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: comfyWorkflow(ckpt, prompt, size, s), client_id: 'ebook' }),
  });
  const id = String(queued?.prompt_id ?? '');
  if (!id) throw new CloudflareError('ComfyUI çizim isteğini almadı.', 'other');
  const until = Date.now() + TIMEOUT;
  for (;;) {
    await sleep(2_000);
    const out = comfyOutput(await comfyJson(base, `/history/${encodeURIComponent(id)}`), id);
    if (out === 'error') throw new CloudflareError('ComfyUI çizerken hata verdi (bilgisayardaki ComfyUI penceresine bakın).', 'other');
    if (out) {
      const q = `filename=${encodeURIComponent(out.filename)}&subfolder=${encodeURIComponent(out.subfolder)}&type=${encodeURIComponent(out.type)}`;
      const tmp = new File(Paths.cache, `comfy-${id}.png`);
      const file = await File.downloadFileAsync(`${base}/view?${q}`, tmp, { idempotent: true });
      try {
        return await file.base64();
      } finally {
        if (file.exists) file.delete();
      }
    }
    if (Date.now() > until) throw new CloudflareError('ComfyUI 5 dakikada çizemedi.', 'busy');
  }
}
