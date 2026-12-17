import { defineConfig } from 'vitest/config';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Runs the alprints fork's specs until upstream's own vitest setup reaches main:
//   pnpm exec vitest run --config vitest.fork.config.mts
const root = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      ['backend', 'apps/backend/src'],
      ['orchestrator', 'apps/orchestrator/src'],
      ['helpers', 'libraries/helpers/src'],
      ['nestjs-libraries', 'libraries/nestjs-libraries/src'],
    ].map(([name, path]) => ({
      find: new RegExp(`^@gitroom/${name}/(.*)$`),
      replacement: resolve(root, `${path}/$1`),
    })),
  },
  oxc: {
    decorator: {
      legacy: true,
      emitDecoratorMetadata: true,
      strictNullChecks: false,
    },
  },
  test: {
    environment: 'node',
    include: ['apps/**/*.spec.ts', 'libraries/**/*.spec.ts'],
    exclude: ['**/node_modules/**'],
    restoreMocks: true,
    unstubGlobals: true,
  },
});
