import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';

const uiRoot = fileURLToPath(new URL('../packages/ui/', import.meta.url));

export default defineConfig({
  root: fileURLToPath(new URL('./', import.meta.url)),
  plugins: [vue()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: `${uiRoot}dist/client`,
    emptyOutDir: true,
    minify: true,
    cssCodeSplit: false,
    lib: {
      entry: `${uiRoot}src/client-entry.ts`,
      name: 'GuitarDslUI',
      formats: ['iife'],
      fileName: () => 'ui.js',
      cssFileName: 'ui'
    },
    rollupOptions: { output: { inlineDynamicImports: true } }
  }
});
