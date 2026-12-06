import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Duplex } from 'node:stream';
import test from 'node:test';
import { configureWisp, createProductionServer, loadChemicalRuntime, readConfig, upgradeRejection } from '../server/index.js';

const quiet = { log() {}, warn() {}, error() {} };

// Exercise real Express/HTTP response objects on an in-memory socket. No listen(),
// resident server, outbound proxy request, or browser is involved.
class MemorySocket extends Duplex {
  _read() {}
  _write(_chunk, _encoding, callback) { callback(); }
}

async function request(backend, url, { method = 'GET', headers = {} } = {}) {
  const socket = new MemorySocket();
  const req = new IncomingMessage(socket);
  req.url = url;
  req.method = method;
  req.httpVersion = '1.1';
  req.headers = { host: 'localhost:3000', accept: '*/*', ...headers };
  req.complete = true;
  const res = new ServerResponse(req);
  res.assignSocket(socket);
  // Node's real HTTP connection handler forwards this event to ServerResponse.
  // We bypass that parser because the request is constructed directly.
  socket.on('drain', () => res.emit('drain'));
  const chunks = [];
  const write = res.write.bind(res);
  const end = res.end.bind(res);
  res.write = (chunk, ...args) => { chunks.push(Buffer.from(chunk)); return write(chunk, ...args); };
  res.end = (chunk, ...args) => {
    if (typeof chunk === 'string' || Buffer.isBuffer(chunk)) chunks.push(Buffer.from(chunk));
    return end(chunk, ...args);
  };
  const finished = new Promise((resolve, reject) => {
    res.once('finish', resolve);
    res.once('error', reject);
    const timer = setTimeout(() => reject(new Error(`In-memory response timed out: ${method} ${url}, status ${res.statusCode}`)), 3000);
    res.once('finish', () => clearTimeout(timer));
    res.once('error', () => clearTimeout(timer));
  });
  backend.server.emit('request', req, res);
  await finished;
  socket.destroy();
  return { status: res.statusCode, headers: res.getHeaders(), body: Buffer.concat(chunks) };
}

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'element-backend-'));
  await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>backend fixture</title>');
  await mkdir(path.join(dir, 'assets'));
  await writeFile(path.join(dir, 'assets', 'app.js'), 'console.log("fixture");');
  const runtime = await loadChemicalRuntime();
  const backend = await createProductionServer({ distDir: dir, env: {}, runtime, logger: quiet });
  t.after(async () => { await backend.stop(); await rm(dir, { recursive: true, force: true }); });
  return { backend, runtime, dir };
}

test('PORT/HOST defaults and validation', () => {
  assert.deepEqual(readConfig({}), { port: 3000, host: '0.0.0.0' });
  assert.deepEqual(readConfig({ PORT: '8080', HOST: '127.0.0.1' }), { port: 8080, host: '127.0.0.1' });
  assert.equal(readConfig({ HOST: '::1' }).host, '::1');
  for (const PORT of ['', '0', '-1', '65536', '3000junk', '3.5', ' 3000']) {
    assert.throws(() => readConfig({ PORT }), /PORT/);
  }
  for (const HOST of ['', 'https://example.com', 'host name', 'host\0']) {
    assert.throws(() => readConfig({ HOST }), /HOST/);
  }
});

test('missing production build fails before listening', async () => {
  await assert.rejects(createProductionServer({ distDir: '/definitely-missing-element-build', env: {} }), /pnpm build/);
});

test('installed Chemical assets exist and Wisp options are real', async () => {
  const runtime = await loadChemicalRuntime();
  assert.equal(typeof runtime.Chemical, 'function');
  assert.equal(typeof runtime.wisp.routeRequest, 'function');
  configureWisp(runtime.wisp);
  assert.equal(runtime.wisp.options.allow_private_ips, false);
  assert.equal(runtime.wisp.options.allow_loopback_ips, false);
  assert.throws(() => configureWisp({ routeRequest() {}, options: {} }), /required server API/);
  for (const asset of runtime.assets.values()) assert.ok((await readFile(asset.file)).length > 0);
  assert.match(await readFile(runtime.assets.get('/sw.js').file, 'utf8'), /controller\/controller\.sw\.js/);
});

test('HTTP routes, headers and SPA behavior without a listener', async (t) => {
  const { backend, runtime } = await fixture(t);
  assert.equal(backend.server.listening, false);
  const health = await request(backend, '/healthz');
  assert.equal(health.status, 200);
  assert.deepEqual(JSON.parse(health.body.toString()), { status: 'ok' });
  assert.equal(health.headers['cache-control'], 'no-store');
  assert.equal(health.headers['cross-origin-opener-policy'], 'same-origin');
  assert.equal(health.headers['cross-origin-embedder-policy'], 'require-corp');
  assert.equal(health.headers['x-powered-by'], undefined);
  assert.equal((await request(backend, '/healthz', { method: 'HEAD' })).status, 200);

  for (const [url, asset] of runtime.assets) {
    const response = await request(backend, `${url}?version=fixture`);
    assert.equal(response.status, 200, url);
    assert.ok(response.headers['content-type'].startsWith(asset.type), url);
    assert.deepEqual(response.body, await readFile(asset.file), url);
    assert.equal(response.headers['cache-control'], 'no-cache', url);
  }
  const worker = await request(backend, '/sw.js');
  assert.equal(worker.headers['service-worker-allowed'], '/');
  const head = await request(backend, '/scramjet/scramjet.wasm', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body.length, 0);
  assert.equal((await request(backend, '/sw.js', { method: 'POST' })).status, 405);

  assert.match((await request(backend, '/workspace', { headers: { accept: 'text/html' } })).body.toString(), /backend fixture/);
  assert.equal((await request(backend, '/assets/app.js')).status, 200);
  for (const url of ['/scramjet/missing.js', '/controller/missing', '/clients/missing', '/~/sj/uncontrolled/page', '/assets/missing.js', '/.env', '/%2eenv', '/.git/config']) {
    assert.equal((await request(backend, url)).status, 404, url);
  }
  assert.equal((await request(backend, '/invalid%path')).status, 400);
  assert.equal((await request(backend, '/workspace', { headers: { accept: 'application/json' } })).status, 404);
  assert.equal((await request(backend, '/wisp/')).status, 426);
  const stopped = await backend.stop();
  assert.equal(stopped.forced, false);
  assert.equal((await request(backend, '/healthz')).status, 503);
  await assert.rejects(backend.start(), /stopped/);
});

test('upgrade allowlist and same-origin policy', () => {
  const req = { url: '/wisp/', headers: { upgrade: 'websocket', host: 'example.com', origin: 'https://example.com' } };
  assert.equal(upgradeRejection(req), null);
  assert.equal(upgradeRejection(req, true), 503);
  assert.equal(upgradeRejection({ ...req, url: '/other/' }), 404);
  assert.equal(upgradeRejection({ ...req, url: '/wisp/destination:443' }), 404);
  assert.equal(upgradeRejection({ ...req, url: '/wisp/?query=1' }), 404);
  assert.equal(upgradeRejection({ ...req, headers: { ...req.headers, upgrade: 'not-websocket' } }), 400);
  assert.equal(upgradeRejection({ ...req, headers: { ...req.headers, origin: 'https://evil.example' } }), 403);
  assert.equal(upgradeRejection({ ...req, headers: { ...req.headers, origin: 'null' } }), 403);
  assert.equal(upgradeRejection({ url: '/wisp/', headers: { upgrade: 'websocket', host: 'localhost:3000' } }), null);
});

test('unknown WebSocket upgrades are closed without invoking Wisp', async (t) => {
  const { backend } = await fixture(t);
  let response = '';
  const socket = new MemorySocket();
  socket.end = (data) => { response = data; };
  backend.server.emit('upgrade', { url: '/unknown/', headers: {} }, socket, Buffer.alloc(0));
  assert.match(response, /^HTTP\/1\.1 404 Not Found/);
  socket.destroy();
});

test('start passes HOST/PORT to Node and rejects a simulated bind error', async (t) => {
  const { backend } = await fixture(t);
  const error = Object.assign(new Error('address already in use'), { code: 'EADDRINUSE' });
  let listenOptions;
  backend.server.listen = (options) => {
    listenOptions = options;
    queueMicrotask(() => backend.server.emit('error', error));
    return backend.server;
  };
  await assert.rejects(backend.start(), (actual) => actual === error);
  assert.deepEqual(listenOptions, { host: '0.0.0.0', port: 3000 });
  assert.equal(backend.server.listening, false);
});

test('valid Wisp upgrades use the configured handler and stop destroys upgraded sockets', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'element-upgrade-'));
  await writeFile(path.join(dir, 'index.html'), '<title>upgrade fixture</title>');
  const runtime = await loadChemicalRuntime();
  let calls = 0;
  const fakeWisp = {
    options: { allow_private_ips: true, allow_loopback_ips: true },
    routeRequest(req, socket, head) {
      assert.equal(req.url, '/wisp/');
      assert.ok(socket instanceof MemorySocket);
      assert.equal(head.length, 0);
      calls++;
    },
  };
  const backend = await createProductionServer({ distDir: dir, env: {}, logger: quiet, runtime: { ...runtime, wisp: fakeWisp } });
  t.after(async () => { await backend.stop(); await rm(dir, { recursive: true, force: true }); });
  assert.equal(fakeWisp.options.allow_private_ips, false);
  assert.equal(fakeWisp.options.allow_loopback_ips, false);
  const socket = new MemorySocket();
  backend.server.emit('upgrade', { url: '/wisp/', headers: { upgrade: 'websocket', host: 'localhost:3000' } }, socket, Buffer.alloc(0));
  assert.equal(calls, 1);
  assert.equal(socket.destroyed, false);
  await backend.stop();
  assert.equal(socket.destroyed, true);
});
