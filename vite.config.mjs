import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The packaged app only loads its own files. The dev server needs inline
// scripts for hot reload, so the policy is added at build time.
const csp = {
  name: 'content-security-policy',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta',
    injectTo: 'head-prepend',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: "default-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'",
    },
  }],
};

export default defineConfig({
  root: 'app/renderer',
  base: './',
  plugins: [react(), csp],
  server: { port: 5173, strictPort: true },
  build: { target: 'es2022', outDir: '../../dist/renderer', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
});
