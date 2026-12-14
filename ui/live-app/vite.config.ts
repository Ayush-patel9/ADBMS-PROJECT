import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const backend = process.env.ADBMS_API_URL ?? 'http://127.0.0.1:8000';
const paths = ['/optimize', '/examples', '/health', '/benchmarks', '/studio'];

export default defineConfig({
  plugins: [react()],
  build: { outDir: process.env.ADBMS_UI_DIST ?? '../../target/studio-ui', emptyOutDir: false },
  server: { proxy: Object.fromEntries(paths.map(path => [path, backend])) },
});
