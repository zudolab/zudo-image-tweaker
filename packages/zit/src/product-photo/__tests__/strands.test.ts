import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { retainStrands } from '../strands.js';

// A product with one thin lead emerging from its right side. The model
// identifies only the body and the first column of the lead.
const width = 96,
  height = 64;
const index = (x: number, y: number) => y * width + x;

function fixture(start = 24, end = 77, shade = 20) {
  const image = Buffer.alloc(4 * width * height, 255);
  const mask = Buffer.alloc(width * height);
  for (let y = 12; y < 52; y++) {
    for (let x = 8; x < 32; x++) {
      const i = index(x, y);
      image.fill(48, 4 * i, 4 * i + 3);
      mask[i] = 255;
    }
  }
  for (let x = start; x < end; x++) {
    const i = index(x, 30);
    image.fill(shade, 4 * i, 4 * i + 3);
    if (x === 32 && start < 32) mask[i] = 155;
  }
  return { image, mask };
}

describe('thin strand refinement', () => {
  it('follows a narrow connected lead but leaves detached clutter untouched', () => {
    const { image, mask } = fixture();
    for (let x = 32; x < 80; x++) image.fill(20, 4 * index(x, 40), 4 * index(x, 40) + 3);
    const output = retainStrands(mask, image, width, height);
    for (let x = 32; x < 77; x++) {
      expect(output[index(x, 30)]).toBe(255);
      expect(output[index(x, 40)]).toBe(0);
      expect(output[index(x, 31)]).toBe(0);
    }
    expect(mask[index(60, 30)]).toBe(0);
  });
  it.each([
    ['line reaching the frame', 24, width, 20],
    ['disconnected line', 35, 80, 20],
    ['short speck', 24, 37, 20],
    ['weak contrast', 24, 80, 220],
  ] as const)('rejects a %s', (_, start, end, shade) => {
    const { image, mask } = fixture(start, end, shade);
    expect(retainStrands(mask, image, width, height)).toEqual(mask);
  });
});

// Like the browser chunk guard, exercise the built subpath. The standalone
// checker also runs unchanged inside a clean npm tarball consumer.
it('keeps exposed cable recall and precision high on all three backgrounds', () => {
  const script = fileURLToPath(new URL('../../../scripts/check-segmentation.mjs', import.meta.url));
  execFileSync(process.execPath, [script], { timeout: 55000 });
}, 60000);
