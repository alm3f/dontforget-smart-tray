import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { build } from 'vite';

const outDir = '.cache/pi-build-test';

before(async () => {
  await build({ configFile: 'vite.pi.config.ts', logLevel: 'silent', build: { outDir, emptyOutDir: true } });
});

test('the production Pi graph excludes every stock admin, demo, storage and write module', () => {
  const audit = JSON.parse(readFileSync(resolve(outDir, 'pi-build-audit.json'), 'utf8'));
  assert.deepEqual(audit.sourceModules, [
    'src/index.css', 'src/pi/PiApp.tsx', 'src/pi/PiDashboard.tsx',
    'src/pi/main.tsx', 'src/pi/monitor.ts', 'src/pi/state.ts', 'src/pi/tray.ts',
  ].sort());
  assert.equal(audit.entry, 'pi.html');
});

test('Pi HTML uses only bundled assets, has a restrictive CSP and no external fonts', () => {
  const html = readFileSync(resolve(outDir, 'pi.html'), 'utf8');
  assert.match(html, /connect-src 'self'/);
  assert.match(html, /default-src 'none'/);
  assert.doesNotMatch(html, /https?:\/\/|preconnect|unsafe-inline|unsafe-eval|src\/main.tsx/);
  assert.match(html, /\.\/assets\/pi-.*\.js/);
});

test('the shipping verifier accepts the real isolated bundle and pins its content hashes', () => {
  const output = execFileSync(process.execPath, ['scripts/verify-pi.mjs', outDir], { encoding: 'utf8' });
  assert.match(output, /Pi distribution verified/);
  assert.match(output, /"sha256": "[a-f0-9]{64}"/);
});
