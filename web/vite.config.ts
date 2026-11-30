import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { alphaTab } from '@coderline/alphatab-vite';

export default defineConfig({
  // alphaTab's plugin copies its music font + soundfont and wires up its web/audio workers.
  plugins: [react(), alphaTab()],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
