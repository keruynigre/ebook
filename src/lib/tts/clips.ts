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

// ---- better follow-along for voices without word times ---------------------------------

/** A stretch of the clip text and when it is spoken. */
export interface Segment {
  pos: number;
  end: number;
  t0: number;
  t1: number;
}

const WORD_RE = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;

function weighted(text: string) {
  const words: { start: number; end: number; w: number; pause: number }[] = [];
  const re = new RegExp(WORD_RE.source, 'gu');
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
  return words;
}

/** Word times when the time of each stretch (sentence) is known: inside a stretch, words share it by length. */
export function timesInSegments(text: string, segments: Segment[]): { start: number; end: number; t0: number; t1: number }[] {
  const words = weighted(text);
  const out: { start: number; end: number; t0: number; t1: number }[] = [];
  for (const s of segments) {
    const ws = words.filter((w) => w.start >= s.pos && w.start < s.end);
    if (!ws.length) continue;
    const total = ws.reduce((a, w, k) => a + w.w + (k < ws.length - 1 ? w.pause : 0), 0);
    const span = Math.max(0.05, s.t1 - s.t0);
    let acc = 0;
    ws.forEach((w, k) => {
      const t0 = s.t0 + (acc / total) * span;
      acc += w.w;
      out.push({ start: w.start, end: w.end, t0, t1: s.t0 + (acc / total) * span });
      if (k < ws.length - 1) acc += w.pause;
    });
  }
  return out;
}

/** Sentence stretches of the text (ends of sentences and paragraphs). */
export function sentences(text: string): { pos: number; end: number }[] {
  const out: { pos: number; end: number }[] = [];
  const re = /[.!?…]+["”’»)]*\s+|\n\s*\n/g;
  let pos = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index + m[0].length;
    if (/[\p{L}\p{N}]/u.test(text.slice(pos, end))) out.push({ pos, end });
    pos = end;
  }
  if (/[\p{L}\p{N}]/u.test(text.slice(pos))) out.push({ pos, end: text.length });
  return out;
}

const B64_INDEX = (() => {
  const t = new Int16Array(128).fill(-1);
  for (let i = 0; i < B64.length; i++) t[B64.charCodeAt(i)] = i;
  return t;
})();

export function decodeBase64(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64_INDEX[clean.charCodeAt(i)];
    const b = B64_INDEX[clean.charCodeAt(i + 1)];
    const c = i + 2 < clean.length ? B64_INDEX[clean.charCodeAt(i + 2)] : 0;
    const d = i + 3 < clean.length ? B64_INDEX[clean.charCodeAt(i + 3)] : 0;
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    if (o < out.length) out[o++] = (n >> 16) & 255;
    if (o < out.length) out[o++] = (n >> 8) & 255;
    if (o < out.length) out[o++] = n & 255;
  }
  return out;
}

/** Quiet stretches (pauses between sentences) of a 16-bit mono WAV, in seconds. */
export function silences(wav: Uint8Array, minGap = 0.18): { s: number; e: number }[] {
  const riff = wav[0] === 0x52 && wav[1] === 0x49 && wav[2] === 0x46 && wav[3] === 0x46;
  const rate = riff ? wav[24] | (wav[25] << 8) | (wav[26] << 16) | (wav[27] << 24) : 24000;
  const data = riff ? 44 : 0;
  const frame = Math.max(1, Math.round(rate * 0.02)); // 20 ms
  const samples = Math.floor((wav.length - data) / 2);
  const rms: number[] = [];
  for (let f = 0; f * frame < samples; f++) {
    let sum = 0;
    const end = Math.min(samples, (f + 1) * frame);
    for (let k = f * frame; k < end; k++) {
      let v = wav[data + 2 * k] | (wav[data + 2 * k + 1] << 8);
      if (v > 32767) v -= 65536;
      sum += v * v;
    }
    rms.push(Math.sqrt(sum / Math.max(1, end - f * frame)));
  }
  if (!rms.length) return [];
  const sorted = [...rms].sort((a, b) => a - b);
  const loud = sorted[Math.floor(sorted.length * 0.9)];
  const quiet = Math.max(120, loud * 0.08);
  const out: { s: number; e: number }[] = [];
  let start = -1;
  for (let f = 0; f <= rms.length; f++) {
    const isQuiet = f < rms.length && rms[f] < quiet;
    if (isQuiet && start < 0) start = f;
    if (!isQuiet && start >= 0) {
      if ((f - start) * 0.02 >= minGap) out.push({ s: start * 0.02, e: f * 0.02 });
      start = -1;
    }
  }
  return out;
}

/**
 * Sentence times for audio without timing data: sentence ends are placed on the
 * pauses heard in the audio (the closest pause to where the sentence should end).
 */
export function alignToSilences(text: string, duration: number, gaps: { s: number; e: number }[]): Segment[] {
  const sents = sentences(text);
  if (!sents.length) return [];
  const words = weighted(text);
  const weightOf = (a: number, b: number) => words.filter((w) => w.start >= a && w.start < b).reduce((s, w) => s + w.w + w.pause, 0);
  const lead = gaps[0] && gaps[0].s < 0.05 ? gaps[0].e : 0;
  const tail = gaps.length && gaps[gaps.length - 1].e > duration - 0.05 ? gaps[gaps.length - 1].s : duration;
  const inner = gaps.filter((g) => g.s > lead + 0.05 && g.e < tail - 0.05);
  const out: Segment[] = [];
  let t = lead;
  let used = 0;
  for (let k = 0; k < sents.length; k++) {
    const s = sents[k];
    const last = k === sents.length - 1;
    let t1 = tail;
    let next = tail;
    if (!last) {
      const rest = weightOf(s.pos, text.length) || 1;
      const guess = t + (weightOf(s.pos, s.end) / rest) * (tail - t);
      // Closest pause to the guess; longer pauses (sentence ends) beat short ones (commas).
      const score = (g: { s: number; e: number }) => Math.abs((g.s + g.e) / 2 - guess) - 2 * (g.e - g.s);
      const reach = Math.max(1.5, (guess - t) * 0.8);
      let best = -1;
      for (let g = used; g < inner.length; g++) {
        const mid = (inner[g].s + inner[g].e) / 2;
        if (mid <= t) continue;
        if (Math.abs(mid - guess) > reach) {
          if (mid > guess) break;
          continue;
        }
        if (best < 0 || score(inner[g]) < score(inner[best])) best = g;
      }
      if (best >= 0) {
        t1 = inner[best].s;
        next = inner[best].e;
        used = best + 1;
      } else {
        t1 = guess;
        next = guess;
      }
    }
    out.push({ pos: s.pos, end: s.end, t0: t, t1: Math.max(t + 0.05, t1) });
    t = next;
  }
  return out;
}

/** Segments from the computer voice server: each spoken piece with its time, found in the clip text in order. */
export function locateSegments(text: string, pieces: { text: string; t0: number; t1: number }[]): Segment[] {
  const out: Segment[] = [];
  let cursor = 0;
  const starts: number[] = [];
  for (const p of pieces) {
    const first = p.text.match(new RegExp(WORD_RE.source, 'u'))?.[0];
    const at = first ? text.indexOf(first, cursor) : -1;
    starts.push(at < 0 ? -1 : at);
    if (at >= 0) cursor = at + first!.length;
  }
  pieces.forEach((p, k) => {
    if (starts[k] < 0) return;
    const nextStart = starts.slice(k + 1).find((x) => x >= 0) ?? text.length;
    out.push({ pos: starts[k], end: nextStart, t0: p.t0, t1: p.t1 });
  });
  return out;
}

/** Inside each known stretch, place the sentences on the pauses heard there too. */
export function refineSegments(text: string, segments: Segment[], gaps: { s: number; e: number }[]): Segment[] {
  const out: Segment[] = [];
  for (const seg of segments) {
    const sub = text.slice(seg.pos, seg.end);
    const span = seg.t1 - seg.t0;
    const inner = gaps
      .filter((g) => g.e > seg.t0 && g.s < seg.t1)
      .map((g) => ({ s: Math.max(0, g.s - seg.t0), e: Math.min(span, g.e - seg.t0) }));
    const parts = alignToSilences(sub, span, inner);
    if (!parts.length) out.push(seg);
    for (const p of parts) out.push({ pos: p.pos + seg.pos, end: p.end + seg.pos, t0: p.t0 + seg.t0, t1: p.t1 + seg.t0 });
  }
  return out;
}

/** Whole sentences as the highlighted unit (word times would only be guesses here). */
export function sentenceSpans(text: string, segments: Segment[]): { start: number; end: number; t0: number; t1: number }[] {
  const out: { start: number; end: number; t0: number; t1: number }[] = [];
  for (const s of segments) {
    const piece = text.slice(s.pos, s.end);
    const lead = piece.length - piece.trimStart().length;
    const trimmed = piece.trim();
    if (!trimmed) continue;
    out.push({ start: s.pos + lead, end: s.pos + lead + trimmed.length, t0: s.t0, t1: s.t1 });
  }
  return out;
}
