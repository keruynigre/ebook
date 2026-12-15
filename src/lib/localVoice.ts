/**
 * Read-aloud on the person's own computer: the Chatterbox server in pc/chatterbox
 * (start.bat) on the same Wi-Fi, e.g. http://192.168.1.20:8890. OpenAI-style
 * /v1/audio/speech that returns a WAV file.
 */
import { normalizeBase } from './localImage';
import { fetchWithTimeout } from './text';

export const LOCAL_TTS_PORT = 8890;

/** The voice server's address: the one saved, else the drawing computer's address on the voice port. */
export function localVoiceBase(ttsUrl: string, imageUrl: string): string {
  const own = normalizeBase(ttsUrl || '');
  if (own) return /:\d+$/.test(own) ? own : `${own}:${LOCAL_TTS_PORT}`;
  const img = normalizeBase(imageUrl || '');
  return img ? img.replace(/:\d+$/, '') + `:${LOCAL_TTS_PORT}` : '';
}

const unreachable = (e: unknown) =>
  new Error(`Bilgisayara ulaşılamadı (${(e as Error).message}). Bilgisayar açık mı, start.bat çalışıyor mu, telefon aynı Wi-Fi'da mı?`);

/** Checks the server; returns its voices. */
export async function testLocalVoice(base: string): Promise<{ device: string; voices: string[] }> {
  let health: any;
  try {
    const { res, body } = await fetchWithTimeout(`${base}/health`, { method: 'GET' }, 10_000, (r) => r.json());
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    health = body;
  } catch (e) {
    throw unreachable(e);
  }
  let voices: string[] = ['default'];
  try {
    const { body } = await fetchWithTimeout(`${base}/v1/audio/voices`, { method: 'GET' }, 10_000, (r) => r.json());
    if (Array.isArray((body as any)?.voices)) voices = (body as any).voices.map(String);
  } catch {
    // the default voice is always there
  }
  return { device: String(health?.device ?? ''), voices };
}

/** Speak `text` on the computer; returns the WAV bytes. */
export async function speakLocal(base: string, text: string, voice: string, lang: 'tr' | 'en'): Promise<Uint8Array> {
  let res: Response;
  let body: ArrayBuffer;
  try {
    ({ res, body } = await fetchWithTimeout(
      `${base}/v1/audio/speech`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'chatterbox-multilingual', input: text, voice, language: lang, response_format: 'wav' }),
      },
      240_000,
      (r) => r.arrayBuffer(),
    ));
  } catch (e) {
    throw unreachable(e);
  }
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      message = JSON.parse(decodeURIComponent(escape(String.fromCharCode(...new Uint8Array(body).slice(0, 2000)))))?.error?.message ?? message;
    } catch {
      // not JSON
    }
    throw new Error(`Bilgisayardaki ses sunucusu hata verdi: ${message}`);
  }
  return new Uint8Array(body);
}
