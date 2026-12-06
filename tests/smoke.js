import assert from 'node:assert/strict';
import { createProductionServer } from '../server/index.js';

// This is a finite, local smoke check, not a resident server. Build first.
const port = process.env.SMOKE_PORT || '3097';
const backend = await createProductionServer({ env: { PORT: port, HOST: '127.0.0.1' } });
const origin = `http://127.0.0.1:${port}`;
try {
  await backend.start();
  for (const [path, type] of [
    ['/', 'text/html'],
    ['/healthz', 'application/json'],
    ['/manus-routes.json', 'application/json'],
    ['/sw.js', 'application/javascript'],
    ['/scramjet/scramjet.js', 'application/javascript'],
    ['/scramjet/scramjet.wasm', 'application/wasm'],
    ['/controller/controller.api.js', 'application/javascript'],
    ['/controller/controller.inject.js', 'application/javascript'],
    ['/controller/controller.sw.js', 'application/javascript'],
  ]) {
    const response = await fetch(origin + path, { signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200, path);
    assert.ok(response.headers.get('content-type')?.includes(type), path);
    assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp', path);
    const bytes = await response.arrayBuffer();
    assert.ok(bytes.byteLength > 0, path);
    console.log(`PASS HTTP ${path} (${bytes.byteLength} bytes)`);
  }
  for (const path of ['/.env', '/%2eenv', '/scramjet/missing.js', '/~/sj/https://example.com']) {
    const response = await fetch(origin + path);
    assert.equal(response.status, 404, path);
    await response.arrayBuffer();
    console.log(`PASS protected or service-worker-only route ${path}`);
  }
  const ws = new WebSocket(`ws://127.0.0.1:${port}/wisp/`);
  ws.binaryType = 'arraybuffer';
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Wisp handshake timed out')), 10000);
      ws.addEventListener('message', (event) => {
        try {
          const bytes = new Uint8Array(event.data);
          assert.ok(bytes.length >= 5, 'valid Wisp packet');
          assert.equal(bytes[0], 3, 'initial Wisp CONTINUE packet');
          clearTimeout(timer);
          resolve();
        } catch (error) { clearTimeout(timer); reject(error); }
      }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Wisp WebSocket connection failed')); }, { once: true });
    });
    console.log('PASS actual Wisp WebSocket upgrade and protocol handshake');
  } finally { ws.close(); }
} finally {
  const result = await backend.stop({ timeoutMs: 2000 });
  assert.equal(result.forced, false, 'server shut down cleanly');
  console.log('PASS bounded production startup and shutdown');
}
