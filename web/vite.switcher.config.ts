import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function inlineSingleFileSwitcher(): Plugin {
  return {
    name: 'inline-single-file-switcher',
    closeBundle() {
      const outDir = resolve(__dirname, '../mcp');
      mkdirSync(outDir, { recursive: true });
      const htmlPath = resolve(outDir, 'switcher.html');
      const jsPath = resolve(outDir, 'switcher-app.js');
      if (!existsSync(htmlPath) || !existsSync(jsPath)) return;

      let html = readFileSync(htmlPath, 'utf8');
      const js = readFileSync(jsPath, 'utf8').replace(/<\/script>/gi, '<\\/script>');
      html = html.replace(/<script\b[^>]*src=["']\.\/switcher-app\.js["'][^>]*><\/script>\s*/i, '');
      html = html.replace(/<\/body>/i, () => `  <script>\n${js}\n</script>\n  </body>`);
      writeFileSync(htmlPath, html, 'utf8');
      rmSync(jsPath, { force: true });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), inlineSingleFileSwitcher()],
  build: {
    outDir: '../mcp',
    emptyOutDir: false,
    cssCodeSplit: false,
    rollupOptions: {
      input: resolve(__dirname, 'switcher.html'),
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: 'switcher-app.js',
      },
    },
  },
});
