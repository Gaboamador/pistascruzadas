import { defineConfig } from 'vite';
import { resolve } from 'node:path';
export default defineConfig({
  publicDir: false,
  build: {
    outDir: 'android/app/src/main/assets/local-engine',
    emptyOutDir: true,
    target: 'es2022',
    lib: { entry: resolve('src/services/local/nativeEngineEntry.js'), name: 'LocalEngineBundle', formats: ['iife'], fileName: () => 'engine.js' },
  },
});
