import { constants } from 'node:fs';
import { access, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const projectDir = fileURLToPath(new URL('../', import.meta.url));
const defaultDistDir = path.join(projectDir, 'dist');

export function readConfig(env = process.env) {
  const rawPort = String(env.PORT ?? '3000');
  if (!/^\d+$/.test(rawPort) || Number(rawPort) < 1 || Number(rawPort) > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535.');
  }
  const host = env.HOST ?? '0.0.0.0';
  if (typeof host !== 'string' || !host || /[\s/\\\0]/.test(host)) {
    throw new Error('HOST must be a hostname or IP address, not a URL.');
  }
  return { port: Number(rawPort), host };
}

async function requireReadableFile(file, description) {
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size === 0) throw new Error('not a nonempty regular file');
    await access(file, constants.R_OK);
  } catch (error) {
    throw new Error(`${description} is missing or unreadable: ${file}`, { cause: error });
  }
}

export async function loadChemicalRuntime() {
  // Resolve dependencies from Chemical's own package, not pnpm's private store layout.
  const chemicalEntry = import.meta.resolve('chemicaljs');
  const chemicalRequire = createRequire(chemicalEntry);
  const { Chemical } = await import(chemicalEntry);
  const express = chemicalRequire('express');
  const bootstrapRequire = createRequire(chemicalRequire.resolve('@mercuryworkshop/proxy-bootstrap'));
  // Use the actual public CommonJS server export. The same instance is configured
  // below and attached to upgrades; do not configure a separate ESM instance.
  const { server: wisp } = bootstrapRequire('@mercuryworkshop/wisp-js/server');

  const { scramjetPath } = chemicalRequire('@mercuryworkshop/scramjet/path');
  const controllerDir = path.dirname(chemicalRequire.resolve('@mercuryworkshop/scramjet-controller'));
  const utilsDir = path.dirname(chemicalRequire.resolve('@mercuryworkshop/scramjet-utils'));
  const assets = new Map([
    ['/sw.js', { file: fileURLToPath(new URL('./sw.js', chemicalEntry)), type: 'application/javascript' }],
    ['/scramjet/scramjet.js', { file: path.join(scramjetPath, 'scramjet.js'), type: 'application/javascript' }],
    ['/scramjet/scramjet.wasm', { file: path.join(scramjetPath, 'scramjet.wasm'), type: 'application/wasm' }],
    ['/scramjet/scramjet-utils.js', { file: path.join(utilsDir, 'scramjet-utils.js'), type: 'application/javascript' }],
    ['/controller/controller.api.js', { file: path.join(controllerDir, 'controller.api.js'), type: 'application/javascript' }],
    ['/controller/controller.inject.js', { file: path.join(controllerDir, 'controller.inject.js'), type: 'application/javascript' }],
    ['/controller/controller.sw.js', { file: path.join(controllerDir, 'controller.sw.js'), type: 'application/javascript' }],
    ['/clients/epoxy-client.js', { file: chemicalRequire.resolve('@mercuryworkshop/epoxy-transport'), type: 'application/javascript' }],
    ['/clients/libcurl-client.js', { file: chemicalRequire.resolve('@mercuryworkshop/libcurl-transport'), type: 'application/javascript' }],
  ]);
  return { Chemical, express, wisp, assets };
}

export function configureWisp(wisp) {
  if (typeof wisp?.routeRequest !== 'function' ||
      !Object.hasOwn(wisp.options ?? {}, 'allow_private_ips') ||
      !Object.hasOwn(wisp.options ?? {}, 'allow_loopback_ips')) {
    throw new Error('Installed Wisp does not expose the required server API and address-blocking options.');
  }
  // These are real wisp-js 0.4.1 options, not Chemical constructor options.
  wisp.options.allow_private_ips = false;
  wisp.options.allow_loopback_ips = false;
}

export function upgradeRejection(req, stopping = false) {
  if (stopping) return 503;
  // Deliberately exclude Wisp's secondary wsproxy /wisp/<destination> mode.
  // Its handler interprets a URL without a trailing slash as a target.
  if (req.url !== '/wisp/') return 404;
  if (req.headers.upgrade?.toLowerCase() !== 'websocket') return 400;
  if (req.headers.origin) {
    try {
      const origin = new URL(req.headers.origin);
      const host = new URL(`http://${req.headers.host}`);
      if (!['http:', 'https:'].includes(origin.protocol) || origin.host !== host.host) return 403;
    } catch {
      return 403;
    }
  }
  return null;
}

function rejectUpgrade(socket, status) {
  const reasons = { 400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 503: 'Service Unavailable' };
  socket.end(`HTTP/1.1 ${status} ${reasons[status]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroySoon?.();
}

/** Create the application without listening or installing process signal handlers. */
export async function createProductionServer({
  env = process.env,
  distDir = defaultDistDir,
  logger = console,
  runtime,
} = {}) {
  const config = readConfig(env);
  distDir = path.resolve(distDir);
  const indexFile = path.join(distDir, 'index.html');
  await requireReadableFile(indexFile, 'Production build; run pnpm build first');
  runtime ??= await loadChemicalRuntime();
  for (const [url, asset] of runtime.assets) {
    await requireReadableFile(asset.file, `Chemical proxy asset ${url}; reinstall the locked dependencies`);
  }
  configureWisp(runtime.wisp);

  // Chemical 3.3.0 exposes app and server. Its start() hardcodes listen(port),
  // omits bind-error rejection, and fetches latest assets at runtime. Compose the
  // exposed app/server instead, keeping the installed frontend/backend versions
  // identical and supporting HOST without monkey-patching Node's listen().
  const chemical = new runtime.Chemical({ port: config.port, staticDir: distDir, spaMode: false });
  const { app, server } = chemical;
  let stopping = false;
  let starting;
  let shutdown;
  const sockets = new Set();
  const upgrades = new Set();

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    next();
  });
  app.get('/healthz', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(stopping ? 503 : 200).json({ status: stopping ? 'shutting-down' : 'ok' });
  });

  app.use((req, res, next) => {
    const asset = runtime.assets.get(req.path);
    if (!asset) return next();
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      res.status(405).end();
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.type(asset.type);
    if (req.path === '/sw.js') res.setHeader('Service-Worker-Allowed', '/');
    // Express handles read failures and HEAD correctly; bootstrap's asynchronous
    // routeRequest sendFile does not expose a rejection handler in this release.
    // The trusted, fixed allowlist lives beneath pnpm's .pnpm directory. This
    // allowance never applies to request-selected files or the frontend dist.
    res.sendFile(asset.file, { cacheControl: false, dotfiles: 'allow' }, (error) => {
      if (error) next(error);
    });
  });

  const reserved = ['/scramjet', '/controller', '/clients', '/wisp', '/~/sj'];
  app.use((req, res, next) => {
    if (reserved.some((prefix) => req.path === prefix || req.path.startsWith(`${prefix}/`))) {
      res.status(req.path === '/wisp/' ? 426 : 404);
      if (req.path === '/wisp/') res.setHeader('Upgrade', 'websocket');
      res.type('text').send(req.path === '/wisp/' ? 'WebSocket upgrade required.\n' : 'Proxy resource not found.\n');
      return;
    }
    next();
  });
  app.use((req, res, next) => {
    let decodedPath;
    try { decodedPath = decodeURIComponent(req.path); }
    catch { res.status(400).type('text').send('Malformed path.\n'); return; }
    if (decodedPath.split('/').some((segment) => segment.startsWith('.'))) {
      res.status(404).type('text').send('Not found.\n');
      return;
    }
    next();
  });
  app.use(runtime.express.static(distDir, { dotfiles: 'deny', index: 'index.html', maxAge: 0 }));
  app.use((req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !req.accepts('html') || path.extname(req.path)) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexFile, (error) => { if (error) next(error); });
  });
  app.use((_req, res) => res.status(404).type('text').send('Not found.\n'));
  app.use((error, _req, res, _next) => {
    if (res.headersSent) {
      res.destroy(error);
      return;
    }
    const status = error.status === 404 || error.code === 'ENOENT' ? 404 :
      error.status === 403 ? 403 : 500;
    if (status === 500) logger.error('[element] Request failed:', error);
    res.status(status).type('text').send(status === 500 ? 'Internal server error.\n' : 'Not found or inaccessible.\n');
  });

  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => { sockets.delete(socket); upgrades.delete(socket); });
  });
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', (error) => logger.warn('[element] WebSocket socket error:', error.message));
    const status = upgradeRejection(req, stopping);
    if (status) { rejectUpgrade(socket, status); return; }
    upgrades.add(socket);
    try {
      runtime.wisp.routeRequest(req, socket, head);
    } catch (error) {
      logger.error('[element] WebSocket upgrade failed:', error);
      socket.destroy();
    }
  });

  function start() {
    if (stopping) return Promise.reject(new Error('Cannot start a stopped server.'));
    if (starting) return starting;
    starting = new Promise((resolve, reject) => {
      function onError(error) {
        server.off('listening', onListening);
        reject(error);
      }
      function onListening() {
        server.off('error', onError);
        resolve(server);
      }
      server.once('error', onError);
      server.once('listening', onListening);
      try {
        server.listen({ port: config.port, host: config.host });
      } catch (error) {
        server.off('error', onError);
        server.off('listening', onListening);
        reject(error);
      }
    });
    return starting;
  }

  function stop({ timeoutMs = 10_000 } = {}) {
    if (shutdown) return shutdown;
    stopping = true;
    shutdown = new Promise((resolve) => {
      // HTTP close alone does not close upgraded sockets. Terminating the
      // underlying socket also tells Wisp to clean up its outgoing streams.
      for (const socket of upgrades) socket.destroy();
      const timer = setTimeout(() => {
        for (const socket of sockets) socket.destroy();
        server.closeAllConnections();
        resolve({ forced: true });
      }, timeoutMs);
      server.close((error) => {
        clearTimeout(timer);
        if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') logger.error('[element] Shutdown failed:', error);
        resolve({ forced: false, error });
      });
      server.closeIdleConnections();
    });
    return shutdown;
  }

  return { app, server, config, start, stop };
}

export async function main() {
  let backend;
  let exitCode = 0;
  let exiting = false;
  async function terminate(reason, code = 0) {
    exitCode = Math.max(exitCode, code);
    if (exiting) return;
    exiting = true;
    console.log(`[element] ${reason}; shutting down.`);
    const result = await backend.stop();
    if (result.forced || (result.error && result.error.code !== 'ERR_SERVER_NOT_RUNNING')) {
      console.error('[element] Shutdown did not complete cleanly within 10 seconds.');
      exitCode = 1;
    }
    process.exit(exitCode);
  }
  try {
    backend = await createProductionServer();
    await backend.start();
    const host = backend.config.host.includes(':') ? `[${backend.config.host}]` : backend.config.host;
    console.log(`[element] Listening on http://${host}:${backend.config.port}; health: /healthz; Wisp: /wisp/`);
    if (backend.config.host !== '127.0.0.1' && backend.config.host !== '::1' && backend.config.host !== 'localhost') {
      console.warn('[element] Network-accessible proxy. Restrict ingress and egress; use HTTPS outside localhost.');
    }
    process.once('SIGINT', () => { void terminate('SIGINT'); });
    process.once('SIGTERM', () => { void terminate('SIGTERM'); });
    serverFailureHandlers();
  } catch (error) {
    console.error(`[element] Startup failed${error.code ? ` (${error.code})` : ''}: ${error.message}`);
    if (error.code === 'EADDRINUSE') console.error('[element] Choose an unused PORT or stop the process holding it.');
    if (error.code === 'EACCES') console.error('[element] Use an unprivileged PORT and check bind permissions.');
    if (backend) await backend.stop();
    process.exitCode = 1;
  }

  function serverFailureHandlers() {
    backend.server.on('error', (error) => {
      console.error('[element] HTTP server error:', error);
      void terminate('HTTP server failure', 1);
    });
    // Do not try to keep serving after an unknown process-level failure.
    process.once('uncaughtException', (error) => {
      console.error('[element] Uncaught exception:', error);
      void terminate('Uncaught exception', 1);
    });
    process.once('unhandledRejection', (error) => {
      console.error('[element] Unhandled rejection:', error);
      void terminate('Unhandled rejection', 1);
    });
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await main();
}
