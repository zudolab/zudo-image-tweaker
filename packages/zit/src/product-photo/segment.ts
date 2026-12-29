import { retainStrands } from './strands.js';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

type Runtime = typeof import('@huggingface/transformers');
const SIZE = 320;
const AREA = SIZE * SIZE;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

// Both src/product-photo and dist/product-photo are two levels below the
// package root. Resolve from this module, independent of the caller's cwd.
function loadModel({ PreTrainedModel }: Runtime) {
  return PreTrainedModel.from_pretrained(resolve(import.meta.dirname, '../../model'), {
    dtype: 'fp32',
    device: 'cpu',
    local_files_only: true,
    session_options: { intraOpNumThreads: 4 },
    env: {
      allowLocalModels: true,
      allowRemoteModels: false,
    },
  });
}

let session: ReturnType<typeof loadModel> | undefined;

async function readSource(input: Buffer | string | URL) {
  if (!(input instanceof URL)) return input;
  if (input.protocol === 'file:') return fileURLToPath(input);
  if (!['http:', 'https:', 'data:'].includes(input.protocol)) {
    throw new Error('Unsupported image URL protocol');
  }
  const response = await fetch(input);
  if (!response.ok) throw new Error(`Image request failed (HTTP ${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}

// Follow the original U²-Net preprocessing: normalize to the brightest
// channel in the image, standardize each RGB plane, then lay out NCHW.
function normalize(pixels: Buffer) {
  const peak = pixels.reduce((a, b) => Math.max(a, b), 1);
  const planes = new Float32Array(AREA * 3);
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < AREA; i++) {
      planes[c * AREA + i] = (pixels[i * 3 + c] / peak - MEAN[c]) / STD[c];
    }
  }
  return planes;
}

// Refine only uncertain pixels using a local color-weighted average of the
// predicted mask. This keeps high-contrast boundaries sharp after upscaling.
function refine(mask: Buffer, rgba: Buffer, width: number, height: number) {
  const refined = Buffer.allocUnsafe(mask.length);
  for (let i = 0; i < mask.length; i++) {
    let alpha = mask[i];
    const offset = i * 4;
    if (alpha >= 2 && alpha <= 253) {
      const x = i % width;
      const y = Math.floor(i / width);
      let sum = 0;
      let weights = 0;
      for (let row = Math.max(0, y - 5); row <= Math.min(height - 1, y + 5); row++) {
        for (let col = Math.max(0, x - 5); col <= Math.min(width - 1, x + 5); col++) {
          const index = row * width + col;
          const neighbor = index * 4;
          const difference =
            Math.abs(rgba[offset] - rgba[neighbor]) +
            Math.abs(rgba[offset + 1] - rgba[neighbor + 1]) +
            Math.abs(rgba[offset + 2] - rgba[neighbor + 2]);
          const weight = 1 / (1 + (difference / 24) ** 2);
          sum += weight * mask[index];
          weights += weight;
        }
      }
      alpha = Math.max(0, Math.min(255, Math.round((sum / weights - 127.5) * 1.7 + 127.5)));
    }
    refined[i] = alpha;
  }
  return refined;
}

export async function segment(input: Buffer | string | URL, runtime: Runtime): Promise<Buffer> {
  const {
    data,
    info: { width, height },
  } = await sharp(await readSource(input))
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const raw = { width, height, channels: 4 as const };
  const pixels = await sharp(data, { raw })
    .removeAlpha()
    .resize(SIZE, SIZE, { fit: 'fill' })
    .raw()
    .toBuffer();
  session ??= loadModel(runtime).catch((error) => {
    session = undefined;
    throw error;
  });
  const model = await session;
  const output = await model({
    input: new runtime.Tensor('float32', normalize(pixels), [1, 3, SIZE, SIZE]),
  });
  const [scores] = Object.values(output) as { data: Float32Array }[];
  const low = scores.data.reduce((a, b) => Math.min(a, b), 1);
  const high = scores.data.reduce((a, b) => Math.max(a, b), 0);
  const alpha = Uint8Array.from(scores.data, (value) =>
    Math.round(255 * (high === low ? value : (value - low) / (high - low))),
  );
  const mask = await sharp(alpha, { raw: { width: SIZE, height: SIZE, channels: 1 } })
    .resize(width, height, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer();
  const refined = refine(mask, data, width, height);
  const foreground = retainStrands(refined, data, width, height);
  for (let i = 0; i < foreground.length; i++) {
    data[4 * i + 3] = Math.round((data[4 * i + 3] * foreground[i]) / 255);
  }
  return sharp(data, { raw }).png().toBuffer();
}
