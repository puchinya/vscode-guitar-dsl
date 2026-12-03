import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: 'dist/client',
    emptyOutDir: true,
    minify: true,
    cssCodeSplit: false,
    lib: {
      entry: 'src/client-entry.ts',
      name: 'GuitarDslUI',
      formats: ['iife'],
      fileName: () => 'ui.js',
      cssFileName: 'ui'
    },
    rollupOptions: {
      output: { inlineDynamicImports: true }
    }
  }
});
