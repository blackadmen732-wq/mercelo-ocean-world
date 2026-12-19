import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  server: {
    port: 4173,
    host: '0.0.0.0',
  },
  build: {
    target: 'es2020',
  },
});
