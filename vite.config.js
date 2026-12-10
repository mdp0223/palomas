import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARED_DIR = path.resolve(__dirname, '../shared');

const SHARED_MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.ktx2': 'image/ktx2',
  '.hdr': 'image/vnd.radiance',
  '.splat': 'application/octet-stream',
  '.spz': 'application/octet-stream',
  '.ksplat': 'application/octet-stream',
  '.ply': 'application/octet-stream'
};

function serveSharedMiddleware() {
  return {
    name: 'serve-workspace-shared',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/shared', (req, res, next) => {
        const clean = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '');
        const full = path.resolve(SHARED_DIR, clean);
        if (!full.startsWith(SHARED_DIR) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
          next();
          return;
        }
        const ext = path.extname(full).toLowerCase();
        res.setHeader('Content-Type', SHARED_MIME[ext] || 'application/octet-stream');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Cache-Control', 'no-store');
        fs.createReadStream(full).pipe(res);
      });
    }
  };
}

export default defineConfig({
  base: './',
  plugins: [serveSharedMiddleware()],
  server: {
    host: true,
    port: 5174,
    allowedHosts: true,
    fs: { allow: ['..'] }
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    rollupOptions: {
      external: (id) => id.startsWith('/shared/')
    }
  }
});
