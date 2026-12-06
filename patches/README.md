# ChemicalJS packaging repair

ChemicalJS 3.3.0's published npm package imports `InternalUrlsPlugin.js` from `Chemical.svelte` and exports it, but omits the file from its `files` whitelist. The patch adds the unmodified module from the official upstream repository and adds it to that whitelist.

Source: https://github.com/chemicaljs/chemical/blob/27f458e5ca88ecf358646adbc3d7042c3391e8ed/InternalUrlsPlugin.js

The checked-in `chemicaljs@3.3.0.patch` is applied automatically by pnpm using `patchedDependencies` in `pnpm-workspace.yaml`. Its hash is recorded in `pnpm-lock.yaml`. No post-install download, runtime GitHub fetch, or manual modification of node_modules is required. The upstream file is covered by ChemicalJS's AGPL-3.0 license.
