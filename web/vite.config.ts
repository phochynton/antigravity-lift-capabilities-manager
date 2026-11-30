import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function inlineSidecarBundle(): Plugin {
  return {
    name: 'inline-sidecar-bundle',
    closeBundle() {
      const outDir = resolve(__dirname, '../sidecars/panel');
      const htmlPath = resolve(outDir, 'index.html');
      const jsPath = resolve(outDir, 'app.js');
      const cssPath = resolve(outDir, 'styles.css');

      let html = readFileSync(htmlPath, 'utf8');
      const js = readFileSync(jsPath, 'utf8').replace(/<\/script>/gi, '<\\/script>');
      const css = readFileSync(cssPath, 'utf8').replace(/<\/style>/gi, '<\\/style>');

      html = html.replace(
        /<link\b[^>]*href=["']\.\/styles\.css["'][^>]*>/i,
        () => `<style>\n${css}\n</style>`,
      );
      html = html.replace(
        /<script\b[^>]*src=["']\.\/app\.js["'][^>]*><\/script>\s*/i,
        '',
      );
      html = html.replace(
        /<\/body>/i,
        () => `  <script>\n${js}\n</script>\n  </body>`,
      );

      writeFileSync(htmlPath, html, 'utf8');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), inlineSidecarBundle()],
  build: {
    outDir: '../sidecars/panel',
    emptyOutDir: false,
    cssCodeSplit: false,
    rollupOptions: {
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'app.js',
        chunkFileNames: 'app-[name].js',
        assetFileNames: (assetInfo) => {
          if (assetInfo.name && assetInfo.name.endsWith('.css')) {
            return 'styles.css';
          }
          return '[name][extname]';
        },
      },
    },
  },
});
