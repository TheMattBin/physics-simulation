import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, posix, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** Recursively lists static files in `public/` with POSIX paths relative to `public/`. */
function readPublicFiles(publicDir: string, dir = publicDir): { fileName: string; content: Buffer }[] {
  if (!publicDir || !existsSync(dir)) return [];
  const out: { fileName: string; content: Buffer }[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...readPublicFiles(publicDir, full));
    } else if (entry.isFile()) {
      const fileName = relative(publicDir, full).split(sep).join(posix.sep);
      out.push({ fileName, content: readFileSync(full) });
    }
  }
  return out;
}

/**
 * Emits `dist/sw.js` from `pwa/service-worker.js` with a deterministic build hash and the full
 * precache list (Rollup chunks/assets plus `public/` files). Modern browsers with service-worker
 * support all use WOFF2, so KaTeX's legacy `.woff`/`.ttf` fallbacks (~876 kB) are omitted.
 */
function servicePrecache(): Plugin {
  let root = process.cwd();
  let publicDir = '';

  const shouldPrecache = (fileName: string) =>
    fileName !== 'sw.js' && !/\.(?:map|woff|ttf)$/.test(fileName);

  return {
    name: 'physlab-service-precache',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      root = config.root;
      publicDir = config.build.copyPublicDir === false ? '' : config.publicDir;
    },
    generateBundle(_, bundle) {
      const buildMarker = 'const BUILD = __PHYSLAB_BUILD__;';
      const filesMarker = 'const FILES = __PHYSLAB_FILES__;';
      const template = readFileSync(join(root, 'pwa/service-worker.js'), 'utf8');
      if (!template.includes(buildMarker) || !template.includes(filesMarker)) {
        throw new Error('pwa/service-worker.js is missing BUILD or FILES placeholder declarations');
      }

      const byName = new Map<string, string | Uint8Array>();
      for (const [fileName, item] of Object.entries(bundle)) {
        if (!shouldPrecache(fileName)) continue;
        byName.set(fileName, item.type === 'chunk' ? item.code : item.source);
      }
      for (const { fileName, content } of readPublicFiles(publicDir)) {
        if (shouldPrecache(fileName) && !byName.has(fileName)) {
          byName.set(fileName, content);
        }
      }

      const sorted = [...byName.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const hash = createHash('sha256').update(template).update('\0');
      for (const [fileName, content] of sorted) {
        hash.update(fileName).update('\0').update(content).update('\0');
      }
      const build = hash.digest('hex').slice(0, 12);
      // Precache './' rather than 'index.html': static servers (including vite preview) redirect
      // /index.html -> /, which marks the cached Response as redirected and breaks SW navigations.
      const files = sorted.map(([fileName]) => (fileName === 'index.html' ? './' : encodeURI(fileName)));

      const source = template
        .replace(buildMarker, () => `const BUILD = ${JSON.stringify(build)};`)
        .replace(filesMarker, () => `const FILES = ${JSON.stringify(files)};`);

      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  // Relative base ensures assets load reliably on any GitHub Pages repo URL or custom domain
  base: './',
  plugins: [react(), tailwindcss(), servicePrecache()],
  build: {
    rollupOptions: {
      output: {
        // Libraries get their own chunks: their hashes survive app-only deploys, so returning
        // visitors keep them cached. Each lab is already its own chunk (see registry.ts).
        manualChunks(id) {
          if (!id.includes('/node_modules/')) return undefined;
          if (id.includes('/node_modules/katex/')) return 'katex';
          if (/\/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react';
          return undefined;
        },
      },
    },
  },
});
