import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

// Each of these suites runs the offline model with four native inference
// threads. Keep them out of the regular pool so they cannot starve timed
// HEIC decoding on small CI runners, and run only one model suite at a time.
const inferenceTests = [
  'src/product-photo/__tests__/remove-background.test.ts',
  'src/product-photo/__tests__/strands.test.ts',
];

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      globals: true,
      environment: 'node',
      // The suite has tests; an empty glob match (e.g. a broken include
      // pattern after a refactor) must fail loudly, not silently pass.
      passWithNoTests: false,
      // Real environment split (issue #68): browser-module tests need DOM
      // (Canvas, ImageBitmap, document) and get jsdom; everything else is
      // server code and stays on plain `node`. This replaces the old
      // convention-only approach of a `// @vitest-environment jsdom` pragma
      // comment at the top of each browser test file. `environmentMatchGlobs`
      // was removed in Vitest 4 (this package pins ^4.1.4) in favour of
      // `projects` — see https://vitest.dev/guide/projects.
      projects: [
        {
          extends: true,
          test: {
            name: 'server',
            environment: 'node',
            include: ['src/**/*.test.ts'],
            exclude: ['src/browser/**', ...inferenceTests],
          },
        },
        {
          extends: true,
          test: {
            name: 'browser',
            environment: 'jsdom',
            include: ['src/browser/**/*.test.ts'],
          },
        },
        {
          extends: true,
          test: {
            name: 'inference',
            environment: 'node',
            include: inferenceTests,
            sequence: { groupOrder: 1 },
            maxWorkers: 1,
          },
        },
      ],
    },
  }),
);
