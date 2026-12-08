import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api-quote/tencent': {
        target: 'https://qt.gtimg.cn',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api-quote\/tencent/, ''),
      },
      '/api-quote/eastmoney': {
        target: 'https://push2.eastmoney.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api-quote\/eastmoney/, ''),
      },
      '/api-fx/boc': {
        target: 'https://www.boc.cn',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api-fx\/boc/, ''),
      },
      '/api-fx/cmb': {
        target: 'https://fx.cmbchina.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api-fx\/cmb/, ''),
      },
    },
  },
});
