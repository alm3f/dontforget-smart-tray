import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const directory = resolve(process.argv[2] ?? 'dist-pi');
const audit = JSON.parse(readFileSync(join(directory, 'pi-build-audit.json'), 'utf8'));
assert.equal(audit.entry, 'pi.html');
assert.deepEqual(audit.sourceModules, [
  'src/index.css', 'src/pi/PiApp.tsx', 'src/pi/PiDashboard.tsx',
  'src/pi/main.tsx', 'src/pi/monitor.ts', 'src/pi/state.ts', 'src/pi/tray.ts',
].sort());

function filesIn(path, prefix = '') {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    assert.ok(!entry.isSymbolicLink(), 'Pi output cannot contain symlinks');
    const name = prefix + entry.name;
    return entry.isDirectory() ? filesIn(join(path, entry.name), name + '/') : [name];
  });
}

const files = filesIn(directory).sort();
const forbidden = /localStorage|sessionStorage|indexedDB|XMLHttpRequest|sendBeacon|WebSocket|EventSource|firebaseio\.com|firebasedatabase\.app|api\.telegram\.org|patchNodeMode|sendTelegramMessage|withSimulatedGatewayOutputs|dontforget_fb_|dontforget_tg_/i;
const hashes = files.map((path) => {
  assert.ok(/^(pi\.html|pi-build-audit\.json|pi-config\.example\.json|assets\/pi-[\w-]+\.(css|js))$/.test(path), `Unexpected Pi output file: ${path}`);
  const bytes = readFileSync(join(directory, path));
  assert.ok(!forbidden.test(bytes.toString('utf8')), `Forbidden stock capability in ${path}`);
  if (path.endsWith('.css')) assert.doesNotMatch(bytes.toString('utf8'), /(?:url\(|@import\s)[\s'"]*(?:https?:)?\/\//i);
  return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
});
const html = readFileSync(join(directory, 'pi.html'), 'utf8');
assert.match(html, /connect-src 'self'/);
assert.match(html, /default-src 'none'/);
assert.doesNotMatch(html, /https?:\/\/|unsafe-inline|unsafe-eval|preconnect/);
for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
  assert.ok(match[1].startsWith('./assets/'), 'Pi HTML must use local bundled assets');
  assert.ok(files.includes(match[1].slice(2)), 'Missing local asset');
}
console.log('Pi distribution verified: isolated read-only graph, local assets, no fixtures or credential configuration.');
console.log(JSON.stringify({ sourceModules: audit.sourceModules, files: hashes }, null, 2));
