import { fileURLToPath } from 'node:url';
import { isAbsolute, relative } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function piBoundary(): Plugin {
  const root = fileURLToPath(new URL('.', import.meta.url));
  const allowed = new Set([
    'src/index.css', 'src/pi/PiApp.tsx', 'src/pi/PiDashboard.tsx',
    'src/pi/main.tsx', 'src/pi/monitor.ts', 'src/pi/state.ts', 'src/pi/tray.ts',
  ]);
  const sources = new Set<string>();
  return {
    name: 'pi-read-only-boundary',
    buildStart() { sources.clear(); },
    transform(_code, id) {
      const clean = id.split('?')[0];
      if (!isAbsolute(clean)) return;
      const path = relative(root, clean).replaceAll('\\', '/');
      if (path.startsWith('node_modules/') || path === 'pi.html') return;
      if (!allowed.has(path)) this.error(`Pi distribution forbids module: ${path}`);
      sources.add(path);
    },
    generateBundle() {
      if (sources.size !== allowed.size) this.error('Pi source graph is incomplete');
      this.emitFile({
        type: 'asset', fileName: 'pi-build-audit.json',
        source: JSON.stringify({ entry: 'pi.html', sourceModules: [...sources].sort() }, null, 2) + '\n',
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), piBoundary()],
  envDir: false,
  envPrefix: [],
  base: './',
  publicDir: 'pi-public',
  build: {
    outDir: 'dist-pi',
    emptyOutDir: true,
    sourcemap: false,
    // Do not include Vite's fetch-based modulepreload polyfill in this read-only graph.
    modulePreload: false,
    rolldownOptions: { input: fileURLToPath(new URL('./pi.html', import.meta.url)) },
  },
});
