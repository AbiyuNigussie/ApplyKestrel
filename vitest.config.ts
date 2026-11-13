import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@applykestrel/shared': `${root}packages/shared/src/index.ts`,
      '@applykestrel/core': `${root}packages/core/src/index.ts`,
      '@applykestrel/database': `${root}packages/database/src/index.ts`,
      '@applykestrel/matching': `${root}packages/matching/src/index.ts`,
      '@applykestrel/applications': `${root}packages/applications/src/index.ts`,
      '@applykestrel/orchestration': `${root}packages/orchestration/src/index.ts`,
      '@applykestrel/ethiojobs': `${root}packages/job-sources-ethiojobs/src/index.ts`
    }
  },
  test: { include: ['apps/**/*.spec.ts', 'packages/**/*.spec.ts', 'tests/**/*.spec.ts'], environment: 'node' }
});
