# Element — ChemicalJS web proxy

A responsive web browsing workspace built with ChemicalJS 3.3.0, Svelte 5, Node.js and pnpm. Includes a URL/search launcher, proxied browser frame with back/forward/reload/home controls, bookmarks, local recent history, search preferences, and helpful startup/loading messages. No Manus account, API key, database, or managed hosting is required to run this ZIP.

## Requirements

Use **Node.js 22.12 or newer** and **pnpm 11.25.0**, the version pinned in `package.json`. Installing dependencies requires an internet connection. The server needs outbound internet access, and any hosting reverse proxy must support WebSocket upgrades.

If pnpm is not installed, install the pinned version:

```sh
npm install --global pnpm@11.25.0
```

## Quick start

Extract the ZIP, open a terminal in the extracted `element` folder, then run:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open **http://localhost:3000** in a modern browser. Wait for “Proxy ready”, enter a website address or a search, and press **Go**. The dev server serves the UI, proxy assets and Wisp transport together. Use Ctrl+K or Command+K to focus the address field.

For production:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open **http://localhost:3000**. `pnpm start` serves the compiled `dist` folder with the Chemical Node.js server; build once before starting. This is not a static-only website: do not upload just `dist` to GitHub Pages or another static host.

## Server configuration

Copy `.env.example` to `.env` if you want to set server options. `pnpm start` loads `.env` automatically. Production uses `PORT` with default `3000` and `HOST` with default `0.0.0.0`. Set `HOST=127.0.0.1` when using it only on your own machine. The dev server's port and host are configured separately in `vite.config.js` and the `dev` script; `.env` server options apply to the production server.

For deployment, see [`server/README.md`](server/README.md). A Dockerfile is included as an optional way to run the same Node.js application. No deployment has been performed for you.

## HTTPS and WebSockets are required outside localhost

Chemical registers a root-scope service worker at `/sw.js`. Browsers allow service workers on **HTTPS** or **localhost**, not on an ordinary HTTP LAN IP. Accessing `http://192.168.x.x:3000` from a phone will therefore not work without HTTPS. Publish under HTTPS, serve at the domain root rather than a subdirectory, and forward `/wisp/` WebSocket upgrades to the Node server. Keep the Chemical routes, controller assets and cross-origin isolation headers intact. Chrome, Edge and Firefox are good starting points; mobile and embedded browser compatibility can vary.

Do not use `vite preview` to run the production proxy. Use `pnpm start` so its WebSocket server and asset routes are available.

## Safety and privacy

This is a **web proxy, not a VPN or an anonymity guarantee**. The server operator and destination sites may see activity. Use only sites you are authorized to access, follow their terms and your network's rules, and avoid entering sensitive credentials into an untrusted proxy.

Do not expose an unrestricted public proxy. Put access control in a reverse proxy or network firewall, restrict outbound traffic, and monitor abuse. The launcher accepts only HTTP/HTTPS URLs and rejects embedded username/password credentials; this validation is not an authorization boundary because WebSocket clients can connect directly to the backend. See `server/README.md` for the backend's network restrictions and remaining limitations.

Bookmarks, search preferences and recent visits are saved in browser localStorage, not on a database. Proxied websites can also store cookies and other state through Scramjet on this application's origin. Clearing recent history does **not** sign you out. Settings includes a best-effort storage reset; open service-worker/database connections may prevent complete deletion. To fully reset, close other proxy tabs and use your browser's “clear site data” controls. Local browser storage denial is handled without preventing browsing.

## Compatibility and troubleshooting

Some sites will not work through Scramjet. DRM-protected media, CAPTCHAs, anti-bot checks, passkeys, OAuth redirects and some logins can fail. A successfully loaded frame does not prove every feature of a site works.

If the proxy stays on “Connecting proxy”, check the browser console and ensure `/scramjet/scramjet.js`, `/controller/controller.api.js`, `/sw.js`, and `/wisp/` are reachable. Make sure the page is on HTTPS or localhost and service workers are allowed. If a site hangs, try another site, reload, and check WebSocket forwarding and the server's outbound connection. After updating dependencies, clear old site data if the service worker is stale.

ChemicalJS 3.3.0's npm release omits `InternalUrlsPlugin.js`. This project includes a reproducible pnpm patch taken from its official repository. **Keep the `patches` folder, `pnpm-workspace.yaml`, and lockfile together.** The patch is applied by `pnpm install`; do not remove it. Details and pinned source are in `patches/README.md`.

The production build may warn about the large Chemical transport bundle and an upstream optional `epoxy.wasm` URL. Epoxy embeds its actual WASM payload, so the fallback URL is not normally fetched. Dependency-provided WebAssembly and the blocklist account for much of the bundle size.

## Checks

```sh
pnpm check
pnpm test
pnpm build
pnpm test:smoke
```

`pnpm check` runs Svelte diagnostics; `pnpm test` runs 14 Node.js tests for the backend, URL validation and stored data. `pnpm test:smoke` temporarily starts a localhost production server, checks HTTP assets and a real Wisp WebSocket protocol handshake, then stops it. Build first; set `SMOKE_PORT` if its default 3097 is in use. These checks passed during packaging. Full browser-level browsing, outbound destination requests and Docker builds were not tested.

## Source layout

`src/App.svelte` contains the launcher, browser controls and dialogs. `src/components` contains shared UI, `src/lib` contains validated URL and local-storage helpers, and `src/styles.css` contains responsive styling. `server/index.js` runs the production server. `public` contains the local favicon and route manifest. `tests` contains the Node.js checks. `patches` contains the Chemical packaging repair.

## License

Element is licensed under **AGPL-3.0-only**, matching ChemicalJS. See `LICENSE`, `THIRD_PARTY_NOTICES.md`, and installed dependency licenses. If you modify and host AGPL-covered software, make its corresponding source available to users as required by that license.

Official Chemical documentation: https://chemicaljs.github.io/
