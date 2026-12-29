// A thin lead can disappear at the model's 320px input resolution. Trace only
// narrow, high-contrast ridges that continue into the predicted foreground.
// A disconnected line or a stripe running off the frame is not a subject cue.
export function retainStrands(mask: Buffer, rgba: Buffer, width: number, height: number) {
  const radius = Math.max(3, Math.round(Math.min(width, height) / 64));
  const steps = [-1, 1, -width, width];
  let seen: Uint8Array | undefined;
  let trace: Uint32Array | undefined;
  let result: Buffer | undefined;
  const luma = (i: number) => (rgba[4 * i] + 2 * rgba[4 * i + 1] + rgba[4 * i + 2]) / 4;

  function inside(i: number) {
    const x = i % width;
    return (
      x >= radius && x < width - radius && i >= radius * width && i < (height - radius) * width
    );
  }

  // Both flanks must be background and either both lighter or both darker.
  function ridge(i: number, step: number) {
    if (mask[i - step] > 48 || mask[i + step] > 48) return false;
    const a = luma(i - step),
      b = luma(i + step),
      center = luma(i);
    return Math.min(a, b) - center >= 55 || center - Math.max(a, b) >= 55;
  }

  function matches(a: number, b: number) {
    for (let c = 0; c < 3; c++) {
      if (Math.abs(rgba[a * 4 + c] - rgba[b * 4 + c]) > 36) return false;
    }
    return true;
  }

  for (let seed = 0; seed < mask.length; seed++) {
    if (seen?.[seed] || mask[seed] < 128 || !inside(seed)) continue;
    if (
      mask[seed - 1] >= 128 &&
      mask[seed + 1] >= 128 &&
      mask[seed - width] >= 128 &&
      mask[seed + width] >= 128
    )
      continue;
    if (!ridge(seed, radius) && !ridge(seed, radius * width)) continue;

    // Require three consecutive color-matched pixels back into the subject.
    const anchored = steps.some(
      (d) =>
        mask[seed + d] >= 128 &&
        mask[seed + 2 * d] >= 128 &&
        mask[seed + 3 * d] >= 224 &&
        matches(seed, seed + d) &&
        matches(seed, seed + 2 * d) &&
        matches(seed, seed + 3 * d),
    );
    if (!anchored) continue;

    // Allocate traversal storage only when there is a plausible attachment.
    seen ??= new Uint8Array(mask.length);
    trace ??= new Uint32Array(Math.min(mask.length, 2 * radius * (width + height)));
    let count = 1,
      span = 0,
      clipped = false;
    trace[0] = seed;
    seen[seed] = 1;
    for (let j = 0; j < count && count < trace.length; j++) {
      const i = trace[j];
      span = Math.max(
        span,
        Math.abs((i % width) - (seed % width)),
        Math.abs(Math.floor(i / width) - Math.floor(seed / width)),
      );
      for (const d of steps) {
        const q = i + d;
        if (seen[q] || !matches(seed, q)) continue;
        if (!inside(q)) {
          clipped = true;
          continue;
        }
        if (!ridge(q, radius) && !ridge(q, radius * width)) continue;
        seen[q] = 1;
        trace[count++] = q;
        if (count === trace.length) break;
      }
    }
    // Reject truncated searches, short flecks and dense regions.
    if (clipped || count === trace.length || span < 3 * radius || count >= 2 * radius * span)
      continue;

    result ??= Buffer.from(mask);
    for (let j = 0; j < count; j++) {
      const i = trace[j];
      result[i] = 255;
      // Approximate subpixel coverage at the outer edge from the core color
      // and the next sample beyond it. Never use recovered alpha as a seed.
      for (const d of steps) {
        const q = i + d;
        const background = luma(i + 2 * d);
        const contrast = background - luma(seed);
        if (Math.abs(contrast) < 85) continue;
        const coverage = (background - luma(q)) / contrast;
        if (coverage > 0 && coverage <= 1)
          result[q] = Math.max(result[q], Math.round(coverage * 255));
      }
    }
  }
  return result ?? mask;
}
