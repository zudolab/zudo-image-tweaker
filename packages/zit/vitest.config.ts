import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

// The gain-map test decodes HEIC twice within the default five seconds.
// Give it its own group between the regular pool (including the DOM boundary
// compiler checks) and model inference so neither competes for CPU.
const realSipsTest = 'src/calibrate/__tests__/real-sips.test.ts';

// Each model suite uses four native inference threads. Run one at a time.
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
            exclude: ['src/browser/**', realSipsTest, ...inferenceTests],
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
            name: 'real-sips',
            environment: 'node',
            include: [realSipsTest],
            sequence: { groupOrder: 1 },
          },
        },
        {
          extends: true,
          test: {
            name: 'inference',
            environment: 'node',
            include: inferenceTests,
            sequence: { groupOrder: 2 },
            maxWorkers: 1,
          },
        },
      ],
    },
  }),
);
