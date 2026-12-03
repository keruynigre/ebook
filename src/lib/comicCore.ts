/** Comic ("resimli") script data and prompt building (no React Native imports, so it can be tested). */

export type BubbleKind = 'speech' | 'thought' | 'narration';

export interface ComicBubble {
  kind: BubbleKind;
  /** Who speaks or thinks; empty for narration. */
  speaker: string;
  tr: string;
  en: string;
}

export interface ComicPanel {
  /** What the picture shows, in English, for the image model. */
  scene: string;
  /** Characters visible in the picture (names as in the cast). */
  characters: string[];
  bubbles: ComicBubble[];
  /** Paragraph (0-based) the picture is shown under in the reader; missing in scripts made for the old comic screen. */
  para?: number;
}

export interface ComicScript {
  chapter: number;
  panels: ComicPanel[];
}

/** Name → fixed English look, kept for the whole book so characters stay the same from panel to panel. */
export type ComicCast = Record<string, string>;

/** How pictures are drawn: false = black and white, true = colour, 'webtoon' = modern colour manhua with dynamic camera. */
export type ArtMode = boolean | 'webtoon';

const WEBTOON_STYLE =
  'cinematic shallow depth of field, sharp focus only on the main characters in front, softly blurred background, ancient Chinese xianxia manhua panel, traditional hanfu robes and ancient architecture, anime style, very thick bold black ink outlines, heavy dark lineart around the main figures, sharp cel shading with hard-edged black shadows, high contrast, vivid saturated colors, glowing highlights, cinematic lighting, every person with a distinct individual face, full color, no modern clothing, no suits, no ties, no text, no speech bubbles';

/** Wuxia manhua look: black-and-white ink with screentones, full colour, or modern webtoon. */
export function comicStyle(color: ArtMode): string {
  if (color === 'webtoon') return WEBTOON_STYLE;
  return color
    ? 'full color Chinese wuxia manhua illustration, clean ink line art, vibrant cel shading, rich colors, cinematic composition, ancient Chinese setting'
    : 'black and white manga illustration, Chinese wuxia manhua, detailed ink line art, screentone shading, high contrast, cinematic composition, ancient Chinese setting, monochrome, no color';
}
/** @deprecated kept for tests; same as comicStyle(false). */
export const COMIC_STYLE = comicStyle(false);

const NO_TEXT = 'no text, no letters, no speech bubbles, no captions, no watermark';
const MAX_PROMPT = 1900;

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Parse Gemini's answer; drops empty panels and fills in missing language with the other one. */
export function parseComicScript(chapter: number, data: any, paragraphs = 0): { script: ComicScript; cast: ComicCast } {
  const cast: ComicCast = {};
  for (const c of Array.isArray(data?.cast) ? data.cast : []) {
    const name = str(c?.name);
    const look = str(c?.look);
    if (name && look && name.length <= 60) cast[name] = look;
  }
  const panels: ComicPanel[] = [];
  for (const p of Array.isArray(data?.panels) ? data.panels : []) {
    const scene = str(p?.scene);
    if (!scene) continue;
    const characters = (Array.isArray(p?.characters) ? p.characters : []).map(str).filter(Boolean).slice(0, 4);
    const bubbles: ComicBubble[] = [];
    for (const b of Array.isArray(p?.bubbles) ? p.bubbles : []) {
      const tr = str(b?.tr);
      const en = str(b?.en);
      if (!tr && !en) continue;
      const kind: BubbleKind = b?.kind === 'thought' || b?.kind === 'narration' ? b.kind : 'speech';
      bubbles.push({ kind, speaker: kind === 'narration' ? '' : str(b?.speaker), tr: tr || en, en: en || tr });
    }
    const panel: ComicPanel = { scene, characters, bubbles: bubbles.slice(0, 4) };
    const para = typeof p?.paragraph === 'number' ? Math.round(p.paragraph) : NaN;
    if (Number.isFinite(para)) panel.para = Math.max(0, paragraphs ? Math.min(paragraphs - 1, para) : para);
    panels.push(panel);
  }
  // Pictures in reading order.
  if (panels.every((x) => x.para !== undefined)) panels.sort((a, b) => a.para! - b.para!);
  return { script: { chapter, panels: panels.slice(0, 20) }, cast };
}

/**
 * Where each picture goes in the text: paragraph index → panel indexes shown under it.
 * Older scripts without paragraph numbers are spread evenly over the chapter.
 */
export function panelSlots(script: ComicScript, paragraphs: number): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const n = script.panels.length;
  if (!n || paragraphs <= 0) return out;
  script.panels.forEach((p, k) => {
    const at = p.para !== undefined ? Math.min(paragraphs - 1, p.para) : Math.min(paragraphs - 1, Math.floor(((k + 1) * paragraphs) / (n + 1)));
    out.set(at, [...(out.get(at) ?? []), k]);
  });
  return out;
}

/** Known looks win: a character keeps the look first given to them. */
export function mergeCast(known: ComicCast, found: ComicCast): ComicCast {
  const out = { ...known };
  const lower = new Set(Object.keys(known).map((k) => k.toLowerCase()));
  for (const [name, look] of Object.entries(found)) if (!lower.has(name.toLowerCase())) out[name] = look;
  return out;
}

/** "male" / "female" read from a character's look, so the model is told outright. */
export function genderOf(look: string): 'male' | 'female' | '' {
  if (/^\s*(object|item|weapon|treasure)\b/i.test(look)) return '';
  const t = ` ${look.toLowerCase()} `;
  const f = /\b(female|woman|women|girl|lady|maiden|princess|queen|empress|sister|mother|daughter|wife|she|her)\b/.test(t);
  const m = /\b(male|man|men|boy|lord|prince|king|emperor|brother|father|son|husband|he|his|beard|bearded)\b/.test(t);
  if (f && !m) return 'female';
  if (m && !f) return 'male';
  // Both: the first word that names one wins ("young woman ... her brother").
  const fi = t.search(/\b(female|woman|girl|lady|maiden)\b/);
  const mi = t.search(/\b(male|man|boy)\b/);
  if (fi >= 0 && (mi < 0 || fi < mi)) return 'female';
  if (mi >= 0) return 'male';
  return '';
}

const lookOf = (cast: ComicCast, name: string) => {
  const n = name.toLowerCase();
  const key = Object.keys(cast).find((k) => k.toLowerCase() === n) ?? Object.keys(cast).find((k) => k.toLowerCase().includes(n) || n.includes(k.toLowerCase()));
  return key ? cast[key] : '';
};

export interface PromptRefs {
  /** Input image 0 is the user's art style picture. */
  style?: boolean;
  /** Character reference cards in input-image order (after the style picture). */
  cards?: string[];
}

/** How the reference pictures are meant to be used, for the image model. */
function refText(refs: PromptRefs): string {
  const out: string[] = [];
  let k = 0;
  if (refs.style) out.push(`Draw in the art style of image ${k++} (style reference only, not its content)`);
  for (const name of refs.cards ?? []) out.push(`image ${k++} is ${name}: keep exactly the same face, hairstyle and clothing`);
  return out.join('. ');
}

/** Names of a panel's characters that have a look in the cast (the ones worth a reference card). */
export function castNames(panel: ComicPanel, cast: ComicCast): string[] {
  const out: string[] = [];
  for (const n of panel.characters) {
    const n2 = n.toLowerCase();
    const key = Object.keys(cast).find((k) => k.toLowerCase() === n2) ?? Object.keys(cast).find((k) => k.toLowerCase().includes(n2) || n2.includes(k.toLowerCase()));
    if (key && !out.includes(key)) out.push(key);
  }
  return out;
}

/** Prompt for a character's reference card (portrait on a plain background). */
export function cardPrompt(name: string, look: string, color: ArtMode = false, styleRef = false): string {
  return [
    styleRef ? 'Draw in the art style of image 0 (style reference only)' : '',
    comicStyle(color),
    ...(/^\s*(object|item|weapon|treasure)\b/i.test(look)
      ? [`reference picture of the item ${name}: ${look}`, 'the whole item centered, clearly visible, plain white background']
      : [`character reference portrait of ${name}: ${look}`, 'upper body, facing the viewer, clear face, plain white background']),
    NO_TEXT,
  ]
    .filter(Boolean)
    .join('. ')
    .slice(0, MAX_PROMPT);
}

/** Text prompt for one panel picture. */
export function panelPrompt(panel: ComicPanel, cast: ComicCast, color: ArtMode = false, refs: PromptRefs = {}): string {
  const STYLE = comicStyle(color);
  const people = panel.characters
    .map((n) => {
      const look = lookOf(cast, n);
      const g = genderOf(look);
      return look ? `${n} (${g ? `${g}, ` : ''}${look})` : '';
    })
    .filter(Boolean);
  const ref = refText(refs);
  // Modern manhua draws without portrait cards, so the looks go in as text; otherwise the model invents generic people.
  if (color === 'webtoon')
    return [ref, STYLE, panel.scene, people.length ? `characters: ${people.slice(0, 4).join('; ')}` : ''].filter(Boolean).join(', ').slice(0, MAX_PROMPT);
  const parts = [ref, STYLE, panel.scene, people.length ? `Characters: ${people.join('; ')}` : '', NO_TEXT].filter(Boolean);
  let prompt = parts.join('. ');
  if (prompt.length > MAX_PROMPT) {
    const head = `${ref ? `${ref}. ` : ''}${STYLE}. ${panel.scene}`.slice(0, MAX_PROMPT - NO_TEXT.length - 4);
    const room = MAX_PROMPT - head.length - NO_TEXT.length - 4;
    const ppl = people.length && room > 40 ? `. Characters: ${people.join('; ')}`.slice(0, room) : '';
    prompt = `${head}${ppl}. ${NO_TEXT}`;
  }
  return prompt;
}

export type ComicQuality = 'ultra' | 'high' | 'balanced' | 'saver';

/**
 * Drawing presets. Cloudflare bills FLUX.2 [klein] per 512×512 tile (26 neurons per
 * output tile, 5.4 per input tile), so smaller panels and fewer references cost less.
 */
export const COMIC_QUALITY: Record<ComicQuality, { width: number; height: number; refs: number; panels: [number, number] }> = {
  // Qwen-Image's own 4:3 size: small faces in the background get enough pixels.
  ultra: { width: 1472, height: 1104, refs: 4, panels: [6, 8] },
  high: { width: 1024, height: 768, refs: 4, panels: [6, 8] },
  balanced: { width: 768, height: 576, refs: 3, panels: [4, 6] },
  saver: { width: 640, height: 480, refs: 2, panels: [3, 4] },
};

/** Pictures per chapter the user can choose; 0 means "as the quality preset suggests". */
export const COMIC_COUNTS = [0, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20];

/** (min, max) pictures per chapter: the chosen count, or the preset's range when `count` is 0. */
export function panelRange(q: ComicQuality, count = 0): [number, number] {
  if (count > 0) return [Math.round(count), Math.round(count)];
  return COMIC_QUALITY[q].panels;
}

/** Rough neurons for one chapter (panels only; character cards come on top, once per character). */
export function chapterCost(q: ComicQuality, count = 0): number {
  const c = COMIC_QUALITY[q];
  const tiles = (c.width * c.height) / (512 * 512);
  const perPanel = tiles * 26.05 + c.refs * 0.88 * 5.37;
  const [min, max] = panelRange(q, count);
  return Math.round(perPanel * ((min + max) / 2));
}

/** The script instructions, asking for `panels` (min, max) pictures. */
export const comicSystem = (panels: [number, number] = [4, 6], webtoon = false) =>
  COMIC_SYSTEM.replace(
    '4 to 6 pictures',
    panels[0] === panels[1] ? `exactly ${panels[0]} pictures` : `${panels[0]} to ${panels[1]} pictures`,
  ) + (webtoon ? WEBTOON_CAMERA : '');

/** Extra camera direction for the modern webtoon look (tall frames, dynamic angles). */
export const WEBTOON_CAMERA = `

STYLE OF THIS BOOK: modern Chinese manhua / donghua, drawn by a strong image model that understands full sentences. Pictures are tall vertical frames. The art style is added automatically; do not write it. These rules replace the "scene" rules above.
FAITHFULNESS (most important, above every other rule): the picture shows exactly what happens in its paragraph: the same people, the same NUMBER of people, the same action, the same place. If three Martial Monarchs attack together, draw three old men attacking together, not one man shouting. If a leader questions a group of elders, draw the leader and the group. A reader who sees the picture next to the paragraph must recognise the moment at once. Never invent a romantic couple, an embrace, a woman or anyone who is not there.
Pick paragraphs with something visible happening (an attack, an arrival, a crowd reacting, a technique, an injury, a council), not lines where someone only talks or thinks.
"scene": 50 to 90 English words in plain sentences, in this order:
1. Camera: wide shot for groups, battles, arrivals and big places; medium shot for two or three people; close-up only for a single strong reaction; low or high angle when it adds power.
2. Who is visible: start with the count by gender ("two men and one woman"), then for each named person write the name followed by the gender ("Chu Yang, a young man", "Mo Qing Wu, a young woman"), exactly as the novel and the cast say, never guessing from the name; how many people, and for each (or each group) gender, rough age (young man, old man with white beard...), clothing (always ancient Chinese: robes, hanfu, armor, never modern clothes) and position in the frame. Every person must look different from the others: give each one their own face (face shape, eyes, nose), hairstyle, age, build and facial hair, e.g. "a thin young man with a sharp chin", "a stocky bald elder with a grey beard", "a scarred middle-aged man with a topknot". Show a crowd only when the text has onlookers or a gathering there; a duel, a talk between two people, a journey or a quiet moment has no crowd. When there is one, it is "onlookers of different ages, builds and faces" (old and young, fat and thin, bearded and clean-shaven). Keep sharp focus on the main characters; background crowds and distant people are softly out of focus (shallow depth of field), never a wall of detailed faces.
3. What they are doing right now, as in the text, and their expressions.
4. Space: turn every distance, height and position in the text into composition. People far apart ("seventy feet apart", "across the square") are small figures on opposite sides of an extreme wide shot with empty space between them, never side by side. People in the sky float high above the ground, seen from below with the crowd's heads in the foreground, never standing on the ground. Someone on a wall, cliff or stage is above the others. Keep who faces whom.
5. The place, time and light.
6. At most one effect (lightning, flames, dark aura, impact flash, glowing qi), none in calm scenes.
Variety: never the same camera twice in a row; at least half of the pictures are wide shots where the place and everyone involved are visible; a shouting face or an outstretched hand toward the viewer at most once per chapter; variety changes the camera, never what happens.
Do not use words like 8k, masterpiece, photorealistic; never ask for written text or speech bubbles.`;

export const COMIC_SYSTEM = `You are an experienced Chinese wuxia/xianxia manhua artist and storyboard director. You have illustrated many cultivation novels and know how to turn a written chapter into a few striking, cinematic pictures that make the reader feel the moment: the tension of a confrontation, the weight of a revelation, the power of a technique.
Your task: choose the moments of this chapter that get an illustration inside the text, like the pictures in an illustrated novel, and write for each one the picture description an image model (FLUX) will draw from.
The chapter is given as numbered paragraphs ("[12] ..."). Return JSON with:
- "panels": 4 to 6 pictures for the most important moments, in reading order. Prefer moments where the main character or other important characters (see the list given) speak or face each other: key dialogue, confrontations, revelations, strong emotions, fights, breakthroughs. Do not pick minor characters' small talk or transitions. Spread the pictures over the chapter and vary them (not the same shot twice in a row). For each picture:
  - "paragraph": the number of the paragraph the picture belongs under (usually the key line of dialogue or the action shown).
  - "scene": one English paragraph (40-90 words) describing ONLY what is visible at that moment, written for the image model:
    1. Start with the camera shot and the main subject: who (always with the gender, e.g. "Chu Yang, a young man"), doing what, with which facial expression and body language (e.g. "Low-angle medium shot of Wang Lin standing on a cliff edge, eyes cold, robe whipping in the wind").
    2. Then the other characters and how they relate in space; give everyone visibly different faces, ages, builds and hairstyles (never identical clones); background crowds softly out of focus (shallow depth of field) (in front of, behind, kneeling before, facing across the courtyard).
    3. Then the setting and atmosphere: place, time of day, weather, light source and mood lighting (candlelight, moonlight through mist, the glow of spiritual energy, sword light, flames).
    Choose the shot like a director: close-up for emotion and revelations, medium shot for dialogue, wide or low-angle shot for power, fights and huge scenery, over-the-shoulder for confrontations. Use concrete, visible details only; no abstract words ("a powerful feeling", "destiny"), no sounds, no thoughts, no names of techniques without saying what they look like. Do not describe the looks of named characters here beyond injuries and clothing changes (their fixed looks are added separately); never ask for written text.
  - "characters": names of the named characters visible in the picture (max 3), exactly as in the cast, plus the name of any key named item visible in it (see below). Only characters who are really present at that paragraph; do not add the main character or anyone else just because they are important.
  Key items: the story's important named weapons and treasures (the main character's special sword, a famous pill furnace, a seal) are kept in the cast like characters, so they look the same in every picture. When one is visible, add its name to "characters" and in "scene" say only its current state (e.g. "the sword, now five of its nine fragments joined, glowing faintly"), not its whole look.
- "cast": for every named character in "panels" who is NOT in the known cast: {"name", "look"} where "look" is a fixed English visual description that STARTS with "male," or "female," (as the novel says; never guess from the name) and makes the person easy to tell apart from everyone in the known cast (a hairstyle, face, build, robe color and one signature detail no one else has), then age, build, face, hairstyle, eyes, typical clothing, notable items), 25-45 words, based on the novel and the notes given, written so an artist could draw the same person every time. For a key named item (weapon, treasure) seen for the first time, add it too, with "look" starting with "object," followed by a fixed description of its shape, size, material, colors, markings and glow (e.g. "object, a long straight double-edged sword, dark iron blade with nine thin glowing seams where its fragments join, plain black hilt wrapped in cord"). Do not repeat characters or items already in the known cast.
Use the same spelling of names everywhere. Answer only with the JSON.`;

export const COMIC_SCHEMA = {
  type: 'OBJECT',
  properties: {
    panels: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          paragraph: { type: 'INTEGER' },
          scene: { type: 'STRING' },
          characters: { type: 'ARRAY', items: { type: 'STRING' } },
        },
        required: ['paragraph', 'scene', 'characters'],
      },
    },
    cast: {
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, look: { type: 'STRING' } }, required: ['name', 'look'] },
    },
  },
  required: ['panels', 'cast'],
};

export const COMIC_HINT =
  '\n\nAnswer format: {"panels": [{"paragraph": number, "scene": string, "characters": [string]}], "cast": [{"name": string, "look": string}]}';

/** User prompt for one chapter. */
export function comicRequest(
  bookTitle: string,
  title: string,
  paragraphs: string[],
  cast: ComicCast,
  notes: { name: string; note: string }[],
  important: string[] = [],
): string {
  const known = Object.entries(cast)
    .slice(0, 80)
    .map(([n, l]) => `- ${n}: ${l}`)
    .join('\n');
  const facts = notes
    .slice(0, 60)
    .map((x) => `- ${x.name}: ${x.note}`)
    .join('\n');
  return `Novel: ${bookTitle}
Chapter: ${title}

Known cast (keep these names; do not describe them again):
${known || '(none yet)'}

Most important characters of the story so far (main character first):
${important.join(', ') || '(unknown; judge from the chapter)'}

Notes about characters so far:
${facts || '(none)'}

Chapter paragraphs:
${paragraphs
  .map((p, k) => `[${k}] ${p}`)
  .join('\n')
  .slice(0, 60_000)}`;
}
