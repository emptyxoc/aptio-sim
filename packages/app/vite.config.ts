import { createReadStream, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { analyserFiles, analyserVersion } from './tools/analyser-version.ts';
import { cspText, DEV_NONCE, SECURITY_HEADERS } from './tools/csp.ts';
import { writeOfflineFiles } from './tools/sw-build.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '../..');

/** Puts the policy into the built page, for hosts that cannot set headers. */
function cspMeta(): Plugin {
  return {
    name: 'aptio-csp-meta',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: () => [{
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: cspText('meta') },
        injectTo: 'head-prepend',
      }],
    },
  };
}

/** Lists the finished build in the service worker and writes `_headers`. */
function offline(): Plugin {
  let outDir = '';
  return {
    name: 'aptio-offline',
    apply: 'build',
    configResolved(config) { outDir = resolve(config.root, config.build.outDir); },
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        const { files, version } = writeOfflineFiles(outDir, readFileSync(resolve(here, 'tools/sw-source.js'), 'utf8'));
        this.info(`service worker ${version} caches ${files.length} files`);
      },
    },
  };
}

/** `virtual:analyser-version`: a fingerprint of the analysis code, so saved results of older code are not reused. */
function analyserStamp(): Plugin {
  const id = '\0virtual:analyser-version';
  return {
    name: 'aptio-analyser-version',
    resolveId: (source) => (source === 'virtual:analyser-version' ? id : null),
    load(source) {
      if (source !== id) return null;
      const files = analyserFiles(root);
      for (const f of files) this.addWatchFile(f);
      return `export const ANALYSER_VERSION = ${JSON.stringify(analyserVersion(root, files))};`;
    },
  };
}

/** The firmware of a folder in corpus-local: its largest file. The pattern keeps the id inside that folder. */
function corpusImage(id: string): { path: string } | undefined {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) return undefined;
  const dir = resolve(root, 'corpus-local', id, 'image');
  try {
    const files = readdirSync(dir).map((f) => resolve(dir, f)).map((path) => ({ path, info: statSync(path) })).filter((f) => f.info.isFile());
    return files.sort((a, b) => b.info.size - a.info.size)[0];
  } catch { return undefined; }
}

/**
 * Development only: serves the files of LOCAL_IMAGES and corpus-local by id, so a real image can be opened
 * without a file dialog (`/?dev-image=<id>`). `apply: 'serve'` and `configureServer` keep it out
 * of the build and of `vite preview`.
 */
function devImages(): Plugin {
  return {
    name: 'aptio-dev-images',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__dev/image', (req, res) => {
        void (async () => {
          // Through Vite, because Node would keep the first version of the list until a restart.
          const { LOCAL_IMAGES } = await server.ssrLoadModule('@aptio/test-corpus') as typeof import('@aptio/test-corpus');
          const id = decodeURIComponent((req.url ?? '').split('?')[0]!.slice(1));
          const image = LOCAL_IMAGES.find((i) => i.id === id) ?? corpusImage(id);
          const remote = req.socket.remoteAddress ?? '';
          const local = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
          if (!image || !local || req.method !== 'GET') { res.statusCode = 404; res.end('unknown image'); return; }
          try {
            res.setHeader('Content-Length', statSync(image.path).size);
          } catch { res.statusCode = 404; res.end('file is not on this machine'); return; }
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('X-File-Name', encodeURIComponent(basename(image.path)));
          createReadStream(image.path).pipe(res);
        })();
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  root: here,
  base: './',
  plugins: [react(), cspMeta(), offline(), analyserStamp(), devImages()],
  ...(command === 'serve' ? { html: { cspNonce: DEV_NONCE } } : {}),
  define: {
    __APP_VERSION__: JSON.stringify((JSON.parse(readFileSync(resolve(here, 'package.json'), 'utf8')) as { version: string }).version),
    __DEV_TOOLS__: JSON.stringify(command === 'serve'),
  },
  server: {
    host: '127.0.0.1',
    port: 5178,
    strictPort: true,
    headers: { 'Content-Security-Policy': cspText('dev'), ...SECURITY_HEADERS },
    fs: { allow: [resolve(root, 'packages'), resolve(root, 'node_modules')] },
  },
  preview: {
    host: '127.0.0.1',
    port: 5179,
    strictPort: true,
    headers: { 'Content-Security-Policy': cspText('header'), ...SECURITY_HEADERS },
  },
  worker: { format: 'es' },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2024',
    // Inlined data: URLs would need wider CSP rules.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 1200,
  },
}));
