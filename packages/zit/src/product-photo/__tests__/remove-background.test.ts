import { describe, expect, it, vi } from 'vitest';

const TRANSFORMERS = '@huggingface/transformers';

describe('removeBackground optional peer contract', () => {
  it('throws ERR_OPTIONAL_PEER_MISSING when the optional peer is not installed', async () => {
    vi.resetModules();
    vi.doMock(TRANSFORMERS, () => {
      const err = new Error(`Cannot find package '${TRANSFORMERS}'`);
      (err as NodeJS.ErrnoException).code = 'ERR_MODULE_NOT_FOUND';
      throw err;
    });

    const { removeBackground } = await import('../index.js');

    await expect(removeBackground(Buffer.from('fake'))).rejects.toMatchObject({
      code: 'ERR_OPTIONAL_PEER_MISSING',
      message: expect.stringMatching(/npm install @huggingface\/transformers/),
    });

    vi.doUnmock(TRANSFORMERS);
    vi.resetModules();
  });

  it('also detects a missing module via the error message when `code` is absent', async () => {
    vi.resetModules();
    vi.doMock(TRANSFORMERS, () => {
      throw new Error(`Cannot find module '${TRANSFORMERS}'`);
    });

    const { removeBackground } = await import('../index.js');

    await expect(removeBackground(Buffer.from('fake'))).rejects.toMatchObject({
      code: 'ERR_OPTIONAL_PEER_MISSING',
    });

    vi.doUnmock(TRANSFORMERS);
    vi.resetModules();
  });

  it('does not misclassify a missing transitive dependency of the peer as the peer itself missing', async () => {
    vi.resetModules();
    vi.doMock(TRANSFORMERS, () => {
      // e.g. one of the peer's own native bindings failed to resolve — a distinct,
      // actionable installation/platform failure, not "the peer isn't installed".
      const err = new Error(
        `Cannot find package 'onnxruntime-node' imported from .../${TRANSFORMERS}/dist/index.mjs`,
      );
      (err as NodeJS.ErrnoException).code = 'ERR_MODULE_NOT_FOUND';
      throw err;
    });

    const { removeBackground } = await import('../index.js');

    let caught: unknown;
    try {
      await removeBackground(Buffer.from('fake'));
    } catch (err) {
      caught = err;
    }

    expect((caught as { code?: string } | undefined)?.code).not.toBe('ERR_OPTIONAL_PEER_MISSING');

    vi.doUnmock(TRANSFORMERS);
    vi.resetModules();
  });

  it('re-throws unrelated import errors unchanged (not mapped to ERR_OPTIONAL_PEER_MISSING)', async () => {
    vi.resetModules();
    vi.doMock(TRANSFORMERS, () => {
      throw new Error('unexpected boom');
    });

    const { removeBackground } = await import('../index.js');

    let caught: unknown;
    try {
      await removeBackground(Buffer.from('fake'));
    } catch (err) {
      caught = err;
    }

    // vitest wraps a factory-thrown error in its own Error with `.cause` set
    // to the original — assert the unrelated failure surfaces unmapped,
    // wherever in the chain it lands, rather than being coerced to our
    // optional-peer error shape.
    expect((caught as { code?: string } | undefined)?.code).not.toBe('ERR_OPTIONAL_PEER_MISSING');
    const messages = [caught, (caught as { cause?: unknown })?.cause]
      .filter((e): e is Error => e instanceof Error)
      .map((e) => e.message);
    expect(messages.some((m) => m.includes('unexpected boom'))).toBe(true);

    vi.doUnmock(TRANSFORMERS);
    vi.resetModules();
  });
});

describe('offline U²-NetP', () => {
  it('ships the reviewed graph and model notices', async () => {
    const { readFile } = await import('node:fs/promises');
    const { createHash } = await import('node:crypto');
    const dir = new URL('../../../model/', import.meta.url);
    const model = await readFile(new URL('onnx/model.onnx', dir));
    const digest = createHash('sha256').update(model).digest('hex');
    expect(model.length).toBe(4625535);
    expect(digest).toBe('4388c5f84eb792d74a77e715c111822b93edf1d5c75360b7ffa8fc09097c11a1');
    expect(await readFile(new URL('NOTICE', dir), 'utf8')).toContain(digest);
    expect(await readFile(new URL('LICENSE', dir), 'utf8')).toContain('Apache License');
  });

  it('only fetches the supplied image URL and propagates a failed response', async () => {
    const { removeBackground } = await import('../index.js');
    const url = new URL('https://example.invalid/product.jpg');
    const request = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', request);
    try {
      await expect(removeBackground(url)).rejects.toThrow('HTTP 404');
      expect(request).toHaveBeenCalledExactlyOnceWith(url);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('segments a synthetic product from buffers, paths and file URLs, preserving alpha', async () => {
    const { mkdtemp, rm } = await import('node:fs/promises');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { pathToFileURL } = await import('node:url');
    const sharp = (await import('sharp')).default;
    const { removeBackground } = await import('../index.js');
    const folder = await mkdtemp(join(tmpdir(), 'zit-segment-'));
    const file = join(folder, 'product photo.tiff');
    const offline = vi.fn(() => {
      throw new Error('unexpected network request');
    });
    vi.stubGlobal('fetch', offline);
    try {
      const input = sharp(
        Buffer.from(`<svg width="320" height="256" xmlns="http://www.w3.org/2000/svg">
        <rect width="320" height="256" fill="white"/>
        <rect x="105" y="45" width="110" height="190" rx="20" fill="#147593"/>
        <rect x="135" y="20" width="50" height="35" fill="#303030"/></svg>`),
      );
      await input.clone().tiff().toFile(file);
      for (const source of [await input.clone().jpeg().toBuffer(), file, pathToFileURL(file)]) {
        const output = sharp(await removeBackground(source));
        expect(await output.metadata()).toMatchObject({
          width: 320,
          height: 256,
          channels: 4,
          format: 'png',
        });
        const alpha = await output.extractChannel(3).raw().toBuffer();
        expect(alpha[0]).toBeLessThan(10);
        expect(alpha[128 * 320 + 160]).toBeGreaterThan(240);
      }
      const translucent = await input.clone().removeAlpha().ensureAlpha(0.5).png().toBuffer();
      const mask = await sharp(await removeBackground(translucent))
        .extractChannel(3)
        .raw()
        .toBuffer();
      expect(mask[128 * 320 + 160]).toBeLessThanOrEqual(128);
      expect(offline).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      await rm(folder, { recursive: true, force: true });
    }
  }, 30000);
});
