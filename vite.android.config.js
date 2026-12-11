import { defineConfig, mergeConfig } from 'vite';
import baseConfig from './vite.config.js';

// Keep the Netlify build unchanged. The Android-hosted guest build carries
// its fonts in CSS, so an intermittent local connection cannot lose a font
// in a separate HTTP request. Other assets keep Vite's normal inline limit.
export default defineConfig(mergeConfig(baseConfig, {
  build: {
    assetsInlineLimit(filePath) {
      return /\.(ttf|otf|woff2?)$/i.test(filePath) ? true : undefined;
    },
  },
}));
