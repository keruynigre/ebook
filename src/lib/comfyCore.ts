/** ComfyUI (SDXL models such as Illustrious-XL) request building; no React Native imports, so it can be tested. */

export const COMFY_QUALITY =
  'masterpiece, best quality, amazing quality, very aesthetic, highres, newest';

export const COMFY_NEGATIVE =
  'lowres, worst quality, bad quality, low quality, bad anatomy, bad hands, extra fingers, missing fingers, extra limbs, deformed, blurry, jpeg artifacts, text, watermark, signature, logo, speech bubble, modern clothing, suit, necktie, nsfw';

/** SDXL draws best near one megapixel: keep the shape, scale to ~1 MP, round to multiples of 64. */
export function comfySize(size: { width: number; height: number }): { width: number; height: number } {
  const scale = Math.sqrt((1024 * 1024) / Math.max(1, size.width * size.height));
  const r = (x: number) => Math.max(512, Math.round((x * scale) / 64) * 64);
  return { width: r(size.width), height: r(size.height) };
}

/** Picks the checkpoint to use: an Illustrious one if there is one, else the first. */
export function pickCheckpoint(names: string[]): string | undefined {
  return names.find((n) => /illustrious/i.test(n)) ?? names.find((n) => /noob|animagine|pony|xl/i.test(n)) ?? names[0];
}

/** The plain text-to-image graph in ComfyUI's API format. */
export function comfyWorkflow(ckpt: string, prompt: string, size: { width: number; height: number }, seed: number) {
  const { width, height } = comfySize(size);
  return {
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: ckpt } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width, height, batch_size: 1 } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: `${COMFY_QUALITY}, ${positiveOnly(prompt)}`, clip: ['4', 1] } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: COMFY_NEGATIVE, clip: ['4', 1] } },
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed,
        steps: 28,
        cfg: 5.5,
        sampler_name: 'euler_ancestral',
        scheduler: 'normal',
        denoise: 1,
        model: ['4', 0],
        positive: ['6', 0],
        negative: ['7', 0],
        latent_image: ['5', 0],
      },
    },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
    '9': { class_type: 'SaveImage', inputs: { filename_prefix: 'ebook', images: ['8', 0] } },
  };
}

/** The saved picture in a /history answer, once the run is finished. */
export function comfyOutput(history: any, promptId: string): { filename: string; subfolder: string; type: string } | 'error' | null {
  const h = history?.[promptId];
  if (!h) return null;
  if (h.status?.status_str === 'error') return 'error';
  for (const out of Object.values(h.outputs ?? {}) as any[]) {
    const img = out?.images?.[0];
    if (img?.filename) return { filename: img.filename, subfolder: img.subfolder ?? '', type: img.type ?? 'output' };
  }
  return h.status?.completed ? 'error' : null;
}

/** SDXL reads "no suits" as "suits": drop the "no …" parts (the negative prompt covers them). */
export function positiveOnly(prompt: string): string {
  return prompt
    .replace(/(^|[,.])\s*no [^,.]*/gi, '$1')
    .replace(/\s*,(\s*,)+/g, ',')
    .replace(/\.\s*,/g, '.')
    .replace(/\.(\s*\.)+/g, '.')
    .replace(/^\s*,\s*|\s*,\s*$/g, '')
    .trim();
}
