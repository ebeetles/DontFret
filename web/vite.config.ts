import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { alphaTab } from '@coderline/alphatab-vite';

export default defineConfig({
  // alphaTab's plugin copies its music font + soundfont and wires up its web/audio workers.
  plugins: [react(), alphaTab()],
  // alphaTab's core is ~1.2 MB on its own; it is loaded once and cached.
  build: { chunkSizeWarningLimit: 1500 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
