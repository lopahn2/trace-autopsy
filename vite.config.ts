import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';

// The UI lives in app/ and builds to static files only. It reads the records from the JSON in app/public/data/.
export default defineConfig({
  root: 'app',
  base: './',
  plugins: [react()],
  server: {port: 4175},
  build: {outDir: '../dist', emptyOutDir: true, target: 'es2022', sourcemap: false},
  test: {root: '.', include: ['agent/test/**/*.test.ts']},
} as never);
