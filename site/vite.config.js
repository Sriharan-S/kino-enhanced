import { defineConfig, transformWithEsbuild } from 'vite';
import { rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { defsSvg, posterSvg } from './scripts/markup.mjs';

const root = import.meta.dirname;
// The build goes straight into the theatre directory's static assets (directory/public), which also
// holds files this project does not own (_headers, _redirects, servers.json, join.html, yt.html,
// kino.png). So the folder is never emptied: the build writes only index.html, 404.html, download.html, the three
// icons from public/ (favicon.svg, apple-touch-icon.png, og.png) and assets/, which it owns and
// clears first so old hashed files do not pile up.
const outDir = resolve(root, '../directory/public');

function landingMarkup() {
  return {
    name: 'kino-markup',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return html.replace('<!--kino:defs-->', defsSvg()).replace('<!--kino:poster-->', posterSvg());
      },
    },
  };
}

/** The critical CSS stays inline (brief 3.1); minify it, since Vite leaves inline styles as written. */
function minifyInlineCss() {
  return {
    name: 'kino-inline-css',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      async handler(html) {
        const parts = [];
        const re = /<style>([\s\S]*?)<\/style>/g;
        let m;
        while ((m = re.exec(html))) parts.push(m);
        let out = html;
        for (const p of parts) {
          const { code } = await transformWithEsbuild(p[1], 'inline.css', { loader: 'css', minify: true });
          out = out.replace(p[0], '<style>' + code.trim() + '</style>');
        }
        return out;
      },
    },
  };
}

/** Clear only assets/ in the output folder before a build (emptyOutDir is off, see above). */
function cleanAssets() {
  return {
    name: 'kino-clean-assets',
    apply: 'build',
    buildStart() {
      rmSync(resolve(outDir, 'assets'), { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  root,
  base: '/',
  appType: 'mpa',
  publicDir: 'public',
  plugins: [cleanAssets(), landingMarkup(), minifyInlineCss()],
  build: {
    outDir,
    emptyOutDir: false,
    target: 'es2020',
    assetsInlineLimit: 0,
    // hero3d (three.js) loads lazily and has its own line in scripts/budget.mjs.
    chunkSizeWarningLimit: 600,
    modulePreload: { polyfill: false },
    cssCodeSplit: false,
    rollupOptions: {
      input: {
        index: resolve(root, 'index.html'),
        404: resolve(root, '404.html'),
        download: resolve(root, 'download.html'),
      },
      output: {
        entryFileNames: 'assets/landing-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});
