import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      $lib: path.resolve(root, 'src/lib')
    }
  },
  define: {
    __APP_VERSION__: JSON.stringify('0.0.0-test')
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    globals: true,
    // Aísla los efectos de módulo (ensureDirs) del cerebrod de pruebas.
    env: { DATA_DIR: '/tmp/opencode/montixy-vitest' }
  }
});
