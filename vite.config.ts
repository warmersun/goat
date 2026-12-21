import { defineConfig } from 'vite';

const typesafeProxy = {
  '/api/typesafe/systemone': {
    target: 'https://api.typesafe.ai',
    changeOrigin: true,
    rewrite: () => '/v1/systemone',
    headers: process.env.TYPESAFE_API_KEY
      ? { Authorization: `Bearer ${process.env.TYPESAFE_API_KEY}` }
      : {},
  },
};

export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    proxy: typesafeProxy,
  },
  preview: {
    proxy: typesafeProxy,
  },
});
