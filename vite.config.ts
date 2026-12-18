import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const dev = (f: string) => fileURLToPath(new URL(`./dev/${f}`, import.meta.url));
const fakes = {
  '@forge/api': dev('fake-forge.ts'),
  '@forge/kvs': dev('fake-forge.ts'),
  '@forge/teamwork-graph': dev('fake-forge.ts'),
  '@forge/resolver': dev('fake-resolver.ts'),
  '@forge/bridge': dev('fake-bridge.ts'),
};

// `vite build` (what ships) uses the real Forge packages. `vite` and the tests use the fakes.
export default defineConfig(({ command, mode }) => ({
  root: 'ui',
  base: './',
  plugins: [react()],
  resolve: { alias: command === 'serve' || mode === 'test' ? fakes : {} },
  build: { outDir: '../static/ui', emptyOutDir: true },
  test: { root: '.', include: ['tests/**/*.test.ts'] },
}));
