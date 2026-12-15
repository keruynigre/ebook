/**
 * Pure helpers for the narrator (kept free of React Native for tests):
 * splitting a chapter into spoken clips, and estimating word times for
 * voices that return audio without them (Gemini).
 */
import { splitForSpeech } from './edge';

/** A piece of one paragraph inside a clip. */
export interface ClipPart {
  para: number;
  /** Where the piece starts inside its paragraph. */
  offset: number;
  /** Where the piece starts inside the clip text. */
  at: number;
  len: number;
}

export interface Clip {
  /** First paragraph of the clip (-1 = chapter title). */
  para: number;
  text: string;
  parts: ClipPart[];
}

export interface SpokenWord {
  para: number;
  start: number;
  end: number;
  t0: number;
  t1: number;
}

const SEP = '\n\n';

/**
 * Clips for a chapter. With `group`, consecutive paragraphs are joined into
 * clips of up to `group` characters (fewer requests, smoother voice); a new
 * clip always starts at paragraph `boundary`, so reading can begin there.
 */
export function buildClips(title: string, paragraphs: string[], group = 0, boundary = -2): Clip[] {
  const pieces: { para: number; offset: number; text: string }[] = [];
  if (title.trim()) pieces.push({ para: -1, offset: 0, text: title });
  paragraphs.forEach((p, k) => {
    if (!/[\p{L}\p{N}]/u.test(p)) return; // scene breaks like "***"
    for (const [offset, text] of splitForSpeech(p, group > 0 ? Math.min(2500, group) : 2500)) pieces.push({ para: k, offset, text });
  });
  const out: Clip[] = [];
  for (const pc of pieces) {
    const last = out[out.length - 1];
    const startsHere = pc.para === boundary && pc.offset === 0;
    if (group > 0 && last && !startsHere && last.text.length + SEP.length + pc.text.length <= group) {
      last.parts.push({ para: pc.para, offset: pc.offset, at: last.text.length + SEP.length, len: pc.text.length });
      last.text += SEP + pc.text;
    } else {
      out.push({ para: pc.para, text: pc.text, parts: [{ para: pc.para, offset: pc.offset, at: 0, len: pc.text.length }] });
    }
  }
  return out;
}

/** Turn a character range of the clip text into a range of its paragraph. */
export function mapToParagraph(clip: Clip, start: number, end: number): { para: number; start: number; end: number } | null {
  for (const p of clip.parts) {
    if (start >= p.at && start < p.at + p.len) {
      return { para: p.para, start: start - p.at + p.offset, end: Math.min(end, p.at + p.len) - p.at + p.offset };
    }
  }
  return null;
}

/**
 * Word times guessed from the audio length: each word gets time by its length,
 * punctuation and paragraph breaks add a pause. Close enough to follow along.
 */
export function estimateWordTimes(text: string, duration: number, lead = 0.15): { start: number; end: number; t0: number; t1: number }[] {
  const words: { start: number; end: number; w: number; pause: number }[] = [];
  const re = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    const after = text.slice(end, end + 4);
    let pause = 0;
    if (/^["”’»)]*\n/.test(after)) pause = 7;
    else if (/^["”’»)]*[.!?…]/.test(after)) pause = 5;
    else if (/^["”’»)]*[,;:—–-]/.test(after)) pause = 2.5;
    words.push({ start: m.index, end, w: m[0].length + 1.5, pause });
  }
  if (!words.length) return [];
  const total = words.reduce((s, x) => s + x.w + x.pause, 0);
  const span = Math.max(0.1, duration - lead - 0.2);
  const out: { start: number; end: number; t0: number; t1: number }[] = [];
  let acc = 0;
  for (const x of words) {
    const t0 = lead + (acc / total) * span;
    acc += x.w;
    const t1 = lead + (acc / total) * span;
    acc += x.pause;
    out.push({ start: x.start, end: x.end, t0, t1 });
  }
  return out;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function decodeHead(base64: string, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + 3 < base64.length && out.length < n; i += 4) {
    const v = [0, 1, 2, 3].map((k) => Math.max(0, B64.indexOf(base64[i + k])));
    out.push((v[0] << 2) | (v[1] >> 4), ((v[1] & 15) << 4) | (v[2] >> 2), ((v[2] & 3) << 6) | v[3]);
  }
  return out;
}

/** Length in seconds of a PCM WAV given as base64 (24 kHz 16-bit mono unless the header says otherwise). */
export function wavSeconds(base64: string): number {
  const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return wavLength(decodeHead(base64, 36), Math.floor((base64.length * 3) / 4) - pad);
}

/** Same, for WAV bytes. */
export function wavBytesSeconds(wav: Uint8Array): number {
  return wavLength(Array.from(wav.subarray(0, 36)), wav.length);
}

function wavLength(h: number[], bytes: number): number {
  const riff = h[0] === 0x52 && h[1] === 0x49 && h[2] === 0x46 && h[3] === 0x46;
  const rate = riff ? h[24] | (h[25] << 8) | (h[26] << 16) | (h[27] << 24) : 24000;
  const channels = riff ? h[22] | (h[23] << 8) : 1;
  const bits = riff ? h[34] | (h[35] << 8) : 16;
  const perSecond = rate * channels * (bits / 8) || 48000;
  return Math.max(0, bytes - (riff ? 44 : 0)) / perSecond;
}
