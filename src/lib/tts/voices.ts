export interface Voice {
  id: string;
  name: string;
  note: string;
  lang: 'tr' | 'en';
  /** Natural Gemini voice (needs a Gemini key); falls back to an Edge voice. */
  gemini?: boolean;
}

/** Gemini voices speak every language; the same list is offered for both. */
const GEMINI: [string, string][] = [
  ['Charon', 'Erkek, sakin anlatıcı'],
  ['Algieba', 'Erkek, yumuşak'],
  ['Sadaltager', 'Erkek, bilge'],
  ['Algenib', 'Erkek, boğuk, dramatik'],
  ['Fenrir', 'Erkek, heyecanlı'],
  ['Kore', 'Kadın, kararlı'],
  ['Sulafat', 'Kadın, sıcak'],
  ['Aoede', 'Kadın, ferah'],
  ['Gacrux', 'Kadın, olgun'],
];

export const GEMINI_PREFIX = 'gemini:';
export const isGeminiVoice = (id: string) => id.startsWith(GEMINI_PREFIX);

/** Voices of the Chatterbox server on the person's computer ("pc:default", "pc:<file name>"). */
export const PC_PREFIX = 'pc:';
export const isPcVoice = (id: string) => id.startsWith(PC_PREFIX);
export function pcVoices(names: string[], lang: 'tr' | 'en'): Voice[] {
  return (names.length ? names : ['default']).map((n) => ({
    id: PC_PREFIX + n,
    name: n === 'default' ? 'Bilgisayar' : `Bilgisayar · ${n}`,
    note: n === 'default' ? 'Chatterbox, hazır ses (sınırsız, bilgisayar açık olmalı)' : 'Chatterbox, kendi kaydınızdan',
    lang,
  }));
}

// Gemini voices first, then the Edge voices (same as the novelvoice Space).
export const VOICES: Voice[] = [
  ...(['tr', 'en'] as const).flatMap((lang) =>
    GEMINI.map(([name, note]) => ({ id: GEMINI_PREFIX + name, name, note: `Doğal (Gemini) · ${note}`, lang, gemini: true })),
  ),
  { id: 'tr-TR-AhmetNeural', name: 'Ahmet', note: 'Erkek, doğal anlatıcı', lang: 'tr' },
  { id: 'tr-TR-EmelNeural', name: 'Emel', note: 'Kadın, sıcak anlatıcı', lang: 'tr' },
  { id: 'en-US-ChristopherNeural', name: 'Christopher', note: 'Fantastik/aksiyon, dramatik', lang: 'en' },
  { id: 'en-US-GuyNeural', name: 'Guy', note: 'Klasik sesli kitap', lang: 'en' },
  { id: 'en-US-EricNeural', name: 'Eric', note: 'Enerjik, ifadeli', lang: 'en' },
  { id: 'en-US-JennyNeural', name: 'Jenny', note: 'Kadın, sıcak anlatıcı', lang: 'en' },
  { id: 'en-GB-RyanNeural', name: 'Ryan', note: 'İngiliz aksanı, fantastik', lang: 'en' },
  { id: 'en-US-AndrewMultilingualNeural', name: 'Andrew', note: 'Rahat, sohbet havası', lang: 'en' },
];

/** Standard (Edge) voices, also used when a Gemini voice cannot speak. */
export const DEFAULT_VOICE = { tr: 'tr-TR-AhmetNeural', en: 'en-US-ChristopherNeural' } as const;
export const DEFAULT_GEMINI_VOICE = GEMINI_PREFIX + 'Charon';

export const voiceName = (id: string) =>
  isPcVoice(id)
    ? pcVoices([id.slice(PC_PREFIX.length)], 'tr')[0].name
    : (VOICES.find((v) => v.id === id)?.name ?? id.replace(GEMINI_PREFIX, ''));
