# Production backend

This server serves the Vite `dist` build, ChemicalJS service worker, installed Scramjet/controller assets, and Wisp WebSocket transport on one origin. It requires Node >=22.12 and the existing pnpm@11.25.0 project dependencies. No custom hosting account, API key, secret, or runtime asset-download service is required.

## Run locally

From the project root:

```sh
pnpm install --frozen-lockfile
pnpm build
cp .env.example .env
pnpm start
```

The existing start script loads `.env` with Node's `--env-file-if-exists`. Existing process environment variables take precedence. Without overrides, `PORT` is **3000** and `HOST` is **0.0.0.0**. The sample `.env` deliberately uses **127.0.0.1** for safer local-only access. Open `http://localhost:3000`, not a LAN address. An all-interface bind is not an access-control mechanism and may expose an open proxy to other machines.

To run behind an HTTPS reverse proxy on the same machine, use `HOST=127.0.0.1 PORT=3000 pnpm start`. Use an unprivileged port from 1 through 65535; invalid values fail startup. The build path is resolved relative to `server/index.js`, not the shell's working directory. When invoking Node from elsewhere, supply the absolute `.env` path yourself if needed.

`GET /healthz` and `HEAD /healthz` return 200 after all required assets have been checked and the listener has started. During shutdown, an already-connected health request receives 503. The endpoint measures local server readiness, not destination reachability, DNS health, or end-to-end browser proxy functionality.

Missing/unreadable assets, invalid configuration, bind errors such as `EADDRINUSE`, and unsupported Wisp APIs fail with a nonzero exit status and a diagnostic. SIGINT/SIGTERM stop accepting connections, terminate upgraded sockets so Wisp can release streams, and allow ordinary HTTP requests up to 10 seconds to drain. A forced shutdown exits nonzero. Unhandled process failures also initiate shutdown rather than continuing to serve in an unknown state.

## HTTPS and WebSocket forwarding

Service workers require a secure browser context: **HTTPS outside localhost**, or the browser's localhost/loopback exception. Plain HTTP on a LAN IP is not sufficient. This Node server is HTTP-only; terminate TLS at your own reverse proxy or ingress. It sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` for the proxy's WebAssembly/transport isolation requirements. Do not strip these headers. Do not add a blanket CSP that blocks the proxy's scripts, workers, WebAssembly, frames, or rewritten documents without testing it.

The reverse proxy must forward both ordinary HTTP requests and **WebSocket upgrades at exactly `/wisp/`**, preserve the original `Host` header, and use suitable WebSocket idle timeouts. Forward `Upgrade` and `Connection` using HTTP/1.1 on the upstream connection. For an HTTPS page the browser uses `wss://<same-host>/wisp/`; for localhost HTTP it uses `ws://localhost:<port>/wisp/`. Do not redirect the WebSocket endpoint or put the application beneath a URL subdirectory. Standard static-only hosting cannot run this backend or provide Wisp's outgoing sockets.

Browser upgrade requests with a nonmatching Origin are rejected. Requests without Origin are allowed for non-browser clients; this is **not authentication**. Only the exact `/wisp/` endpoint is accepted, with no query string. Unknown upgrades and Wisp's secondary `/wisp/<destination>` wsproxy mode are rejected. Normal HTTP at `/wisp/` receives 426.

## Docker

```sh
docker build -t element-proxy .
# Bind the published port to host loopback, not every host interface.
docker run --rm --name element-proxy \
  -p 127.0.0.1:3000:3000 \
  --stop-timeout 15 \
  element-proxy
```

The multi-stage image copies the project's recorded `patches/` before installing the frozen lockfile with pnpm@11.25.0, builds the frontend, prunes development dependencies, and runs as the non-root `node` user. Only the built frontend, production modules, package metadata, and server are copied into the runtime image. Build-time access to npm and the base-image registry is needed; serving does not fetch proxy code from npm. No `.env` secrets or Git metadata are copied into the build context. The runtime does not need a writable asset cache or secret volume.

Inside a container, keep `HOST=0.0.0.0` so port forwarding can reach Node. Restrict the **published host port** or network instead. Do not pass the localhost-oriented example `.env` to Docker unchanged: binding Node to container loopback prevents normal published-port access. The exec-form command delivers SIGTERM directly to Node, and the built-in health check requests `/healthz` without curl. `EXPOSE 3000` is documentation, not a publish rule.

For another port, set `-e PORT=8080 -p 127.0.0.1:8080:8080`; the health check follows `PORT`. For remote use, place the container on a private network behind authenticated HTTPS ingress rather than publishing it publicly.

## Restricting proxy access and outgoing destinations

Wisp can create outgoing TCP/UDP streams from the server's network position. This is not merely a URL renderer. Restrict ingress to trusted users with a host firewall, private network/VPN, or authenticated reverse proxy. If using authentication, enforce it on **both HTTP and the WebSocket handshake**; a protected homepage with an unprotected `/wisp/` still exposes the transport. Do not assume browser Origin checking, CORS, an obscure port, or an undisclosed URL protects the server. There is no built-in user authentication or per-user quota system here.

The actual installed `@mercuryworkshop/wisp-js` 0.4.1 API exposes `server.options.allow_private_ips` and `server.options.allow_loopback_ips`. The backend explicitly sets both to `false` on the **same Wisp module instance used for upgrades**, and fails closed if either option disappears. These are Wisp options, not invented Chemical constructor parameters. The defaults already disable them, but the explicit assignments make the intended policy visible.

The filter checks direct addresses and one DNS-resolved address using `ipaddr.js` ranges. It blocks IPv4 private, loopback, unspecified, link-local, carrier-grade NAT, broadcast and reserved ranges, and recognized IPv6 loopback/link-local ranges. **It is incomplete protection against private-network access:** the installed filter does not include IPv6 `uniqueLocal` in its blocked ranges and does not normalize IPv4-mapped IPv6 addresses. Source-level local checks confirm that `fc00::1`, `::ffff:127.0.0.1`, and `::ffff:10.0.0.1` are not blocked. Filtering and connection perform separate DNS lookups, so this code must not be presented as comprehensive DNS-rebinding protection. Wisp's client IP allow/deny options are marked unimplemented in this version; they are not used here.

For meaningful isolation, enforce outgoing network restrictions outside the application: deny private, loopback, link-local/metadata, IPv6 ULA, mapped-address bypasses and other nonpublic destinations at the host/container network boundary, including UDP. Avoid giving the container access to sensitive LAN services, cloud metadata, host networking, or management endpoints. This implementation intentionally does not invent stronger library options or claim the upstream filter is a complete SSRF firewall. Public destination access remains available to any client that can reach the transport; restrict access, bandwidth and resource use at your ingress/network layer.

## Frontend contract and verified APIs

The installed ChemicalJS 3.3.0 `index.js` and upstream server implementation expose the `Chemical` class with `.app` and `.server`, along with `.start()` and `.stop()`. The stock `.start()` calls private bootstrap helpers, serves assets, and calls `listen(port)` without a host or bind-error rejection. Bootstrap 0.0.5 also downloads latest-major proxy packages on every startup, ignores its advertised download-directory override, and does not implement the version-pin fields advertised by its types. This backend deliberately composes Chemical's **real exposed app/server** and the public Wisp `server.routeRequest(req, socket, head)` API rather than patching `listen`, calling fictitious middleware methods, or using the downloading `.start()` path. Express supplies static-file/HEAD/error handling. Scramjet's exported `/path` helper supplies its actual asset directory; the other assets are resolved from Chemical's installed dependency tree, so pnpm hoisting is not required.

The frontend should use the standard `chemicaljs/Chemical` component or an equivalent controller setup. Keep these root-relative resources on the same origin:

- `/sw.js`, importing `/controller/controller.sw.js`, with root service-worker scope.
- `/scramjet/scramjet.js`, `/scramjet/scramjet.wasm`, and `/scramjet/scramjet-utils.js`.
- `/controller/controller.api.js` and `/controller/controller.inject.js`.
- `/wisp/` as the same-origin `ws:`/`wss:` transport, with the trailing slash.

Installed Epoxy and libcurl transport bundles are also available at `/clients/epoxy-client.js` and `/clients/libcurl-client.js`; the normal Chemical component imports the transports through Vite instead. The proxy's `/~/sj/` namespace is owned by its service worker and is never treated as a server-side SPA route. No `/bootstrap-init.js` dynamic bootstrap integration is used or provided; use the Chemical component/controller initialization, not a separate bootstrap client. Missing proxy resources return errors rather than `index.html`. Nonasset HTML navigation routes can fall back to the SPA. JavaScript, WebAssembly and service-worker resources are revalidated rather than cached indefinitely.

If you change the worker path, controller asset paths, transport URL, or proxy prefix, update the backend route contract deliberately. After replacing frontend/worker dependencies, rebuild and clear or update any stale service-worker installation during troubleshooting. Backend tests do not validate a browser's full proxy flow.

## Validation

```sh
node --check server/index.js
node --test tests/server.test.js
pnpm build
pnpm test:smoke
```

The backend unit tests use real Express/Node HTTP response objects with in-memory sockets. They check configuration errors, missing builds, installed assets, health/HEAD responses, worker scope, MIME types, query-string asset retrieval, SPA/404 separation, Wisp options, upgrade rejection and simulated bind errors. Unit tests do not bind a listener. Importing `server/index.js` does not start a server or install process signal handlers. The separate finite smoke command checks actual localhost startup, HTTP routes, an actual Wisp WebSocket upgrade and initial protocol packet, and shutdown. All passed during packaging. Full browser proxy browsing, outbound destinations, remote TLS and Docker builds remain deployment checks.

### Source references

The installed package files and source maps were used as the implementation authority, with upstream source checked for context: [Chemical server API](https://github.com/chemicaljs/chemical/blob/main/index.js), [Scramjet bootstrap implementation](https://github.com/MercuryWorkshop/scramjet/blob/main/packages/bootstrap/src/server.ts), [Wisp option definitions](https://github.com/MercuryWorkshop/wisp-js/blob/master/src/server/options.mjs), and [Wisp filter implementation](https://github.com/MercuryWorkshop/wisp-js/blob/master/src/server/filter.mjs). Upstream branches may advance; this implementation targets the installed ChemicalJS **3.3.0**, proxy-bootstrap **0.0.5**, Scramjet **2.1.0**, controller **0.1.0**, utils **0.0.3**, and Wisp **0.4.1** dependency set.
