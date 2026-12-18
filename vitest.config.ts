import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [
    {
      name: 'externalize-node-sqlite',
      enforce: 'pre' as const,
      resolveId(id: string) {
        if (id === 'node:sqlite' || id === 'sqlite') return { id: 'node:sqlite', external: true };
        return null;
      },
    },
  ],
  resolve: {
    alias: {
      '@steamer/core': resolve(__dirname, 'packages/core/src/index.ts'),
      '@steamer/node': resolve(__dirname, 'packages/node/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 30000,
  },
});
