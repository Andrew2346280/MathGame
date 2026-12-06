<script>
  import { onMount, tick } from 'svelte';
  import Chemical from 'chemicaljs/Chemical';
  import Frame from 'chemicaljs/Frame';
  import { ArrowUpRight, ArrowRight, ArrowLeft, Bookmark, BookOpen, Clock3, Globe2, Home, Plus, Search, Settings2, ShieldCheck, X, RotateCw, Trash2, Star, Maximize2, Info, ChevronRight, Command, ExternalLink, LoaderCircle } from '@lucide/svelte';
  import Brand from './components/Brand.svelte';
  import { normalizeInput, hostname, isWebURL, relativeTime, SEARCH_ENGINES } from './lib/url.js';
  import { emptyWorkspace, readWorkspace, saveWorkspace } from './lib/storage.js';

  let workspace = $state(emptyWorkspace());
  let hydrated = $state(false);
  let ready = $state(false);
  let chemical = $state();
  let frame = $state();
  let supported = $state(false);
  let startupError = $state('');
  let view = $state('home');
  let address = $state('');
  let currentUrl = $state('');
  let currentTitle = $state('');
  let initialSrc = $state('');
  let loading = $state(false);
  let slow = $state(false);
  let error = $state('');
  let toast = $state('');
  let inputEl = $state();
  let settingsDialog = $state();
  let bookmarkDialog = $state();
  let bookmarkTitle = $state('');
  let bookmarkURL = $state('');
  let bookmarkError = $state('');
  let storageDenied = $state(false);
  let loadTimer;
  let toastTimer;
  let startupTimer;
  let storage;

  const browsing = $derived(Boolean(currentUrl));
  const canBack = $derived(frame?.canBack() ?? false);
  const canForward = $derived(frame?.canForward() ?? false);
  const isBookmarked = $derived(workspace.bookmarks.some((item) => item.url === currentUrl));
  const status = $derived(startupError ? 'Connection unavailable' : ready ? 'Proxy ready' : 'Connecting proxy');

  onMount(() => {
    try { storage = window.localStorage; workspace = readWorkspace(storage); }
    catch { storageDenied = true; }
    hydrated = true;
    supported = window.isSecureContext && 'serviceWorker' in navigator;
    if (!supported) startupError = 'Use HTTPS or open this site at http://localhost:3000. Chemical needs a secure context and service workers.';
    else startupTimer = setTimeout(() => {
      if (!ready) startupError = 'The proxy is taking longer than expected to initialize. Check the console, reload, and make sure service workers and WebSockets are allowed.';
    }, 30000);
    const onError = (event) => {
      if (!ready) {
        startupError = 'The proxy could not initialize. Check your connection, allow service workers, and reload. See the console for technical details.';
      }
    };
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault(); inputEl?.focus(); inputEl?.select();
      }
    };
    window.addEventListener('unhandledrejection', onError);
    window.addEventListener('keydown', onKey);
    return () => {
      clearTimeout(startupTimer); clearTimeout(loadTimer); clearTimeout(toastTimer);
      window.removeEventListener('unhandledrejection', onError);
      window.removeEventListener('keydown', onKey);
    };
  });

  $effect(() => {
    if (!hydrated) return;
    storageDenied = !saveWorkspace(storage, workspace);
  });

  function notify(message) {
    toast = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast = '', 3500);
  }

  function startLoading() {
    loading = true; slow = false;
    clearTimeout(loadTimer);
    loadTimer = setTimeout(() => {
      if (loading) { slow = true; loading = false; }
    }, 30000);
  }

  function record(url, title = '') {
    if (!isWebURL(url)) return;
    const previous = workspace.history.find((item) => item.url === url);
    workspace.history = [{ url, title: title || previous?.title || hostname(url), timestamp: Date.now() }, ...workspace.history.filter((item) => item.url !== url)].slice(0, 100);
  }

  async function navigate(raw = address) {
    error = '';
    if (!ready) { error = startupError || 'The proxy is still connecting. Please wait a moment.'; return; }
    try {
      const url = normalizeInput(raw, workspace.searchEngine);
      const existed = browsing;
      currentUrl = url; currentTitle = hostname(url); address = url;
      startLoading();
      if (existed) frame?.go(url);
      else { initialSrc = url; await tick(); }
    } catch (problem) { error = problem.message; loading = false; }
  }

  function changed(url) {
    if (!url) { currentUrl = ''; address = ''; return; }
    if (!isWebURL(url)) return;
    currentUrl = url; address = url;
    record(url);
  }

  function titleChanged(title) {
    currentTitle = title || hostname(currentUrl);
    const found = workspace.history.find((item) => item.url === currentUrl);
    if (found && title) found.title = title;
  }

  function loaded(event) {
    const iframe = event.currentTarget;
    if (iframe.getAttribute('src') === 'about:blank' || !iframe.getAttribute('src')) return;
    loading = false; slow = false; clearTimeout(loadTimer);
    record(currentUrl, currentTitle);
  }

  function goHome(nextView = 'home') {
    frame?.reset(); currentUrl = ''; initialSrc = ''; address = ''; currentTitle = '';
    view = nextView; loading = false; slow = false; error = ''; clearTimeout(loadTimer);
  }

  function move(direction) {
    startLoading();
    if (direction === 'back') frame?.back(); else frame?.forward();
  }

  function reload() { startLoading(); frame?.reload(); }

  function showBookmarkDialog() {
    bookmarkTitle = browsing ? currentTitle || hostname(currentUrl) : '';
    bookmarkURL = currentUrl; bookmarkError = '';
    bookmarkDialog.showModal();
  }

  function saveBookmark(event) {
    event.preventDefault(); bookmarkError = '';
    try {
      const url = normalizeInput(bookmarkURL);
      if (!bookmarkTitle.trim()) { bookmarkError = 'Give this bookmark a name.'; return; }
      if (workspace.bookmarks.some((item) => item.url === url)) { bookmarkError = 'This website is already bookmarked.'; return; }
      if (workspace.bookmarks.length >= 50) { bookmarkError = 'You can save up to 50 bookmarks. Remove one to make room.'; return; }
      workspace.bookmarks.push({ url, title: bookmarkTitle.trim().slice(0, 120), color: 'lime', letter: bookmarkTitle.trim()[0].toUpperCase() });
      bookmarkDialog.close(); notify('Bookmark saved to this device.');
    } catch (problem) { bookmarkError = problem.message; }
  }

  function toggleBookmark() {
    if (isBookmarked) { workspace.bookmarks = workspace.bookmarks.filter((item) => item.url !== currentUrl); notify('Bookmark removed.'); }
    else showBookmarkDialog();
  }

  function clearHistory() { workspace.history = []; notify('Recent history cleared. Proxy site data is unchanged.'); }

  async function clearSiteData() {
    goHome(); workspace.history = [];
    try {
      for (const key of Object.keys(localStorage)) {
        if (key !== 'element:workspace:v1') localStorage.removeItem(key);
      }
      sessionStorage.clear();
      for (const name of await caches.keys()) await caches.delete(name);
      const databases = indexedDB.databases ? await indexedDB.databases() : [];
      await Promise.all(databases.filter((db) => db.name).map((db) => new Promise((resolve) => {
        const request = indexedDB.deleteDatabase(db.name);
        request.onsuccess = () => resolve(true);
        request.onerror = () => resolve(false);
        request.onblocked = () => resolve(false);
      })));
      notify('Cache and storage cleared where allowed. Close all proxy tabs and clear browser site data to fully sign out.');
    } catch { notify('Some site data could not be cleared. Use your browser’s site-data settings.'); }
  }
</script>

<svelte:head>
  <title>{browsing ? `${currentTitle || hostname(currentUrl)} · Element` : 'Element · A little more room to explore'}</title>
</svelte:head>

{#if supported}
  <Chemical bind:ready bind:this={chemical} onready={() => { startupError = ''; clearTimeout(startupTimer); }} />
{/if}

<div class="app-shell" class:is-browsing={browsing}>
  <aside class="sidebar">
    <button class="brand-button" onclick={() => goHome()} aria-label="Element home"><Brand /></button>
    <span class="rail-caption">YOUR WORKSPACE</span>
    <nav class="main-nav" aria-label="Workspace">
      <button class:active={!browsing && view === 'home'} onclick={() => goHome('home')}><Globe2 size={19} /> <span>Explore</span><span class="nav-shortcut">↗</span></button>
      <button class:active={!browsing && view === 'bookmarks'} onclick={() => goHome('bookmarks')}><Bookmark size={19} /><span>Bookmarks</span><span class="nav-count">{workspace.bookmarks.length}</span></button>
      <button class:active={!browsing && view === 'history'} onclick={() => goHome('history')}><Clock3 size={19} /><span>History</span></button>
    </nav>
    <div class="rail-spacer"></div>
    <div class="rail-note"><span class="little-cross">+</span><p>A focused space.<br />An open web.</p></div>
    <button class="settings-button" onclick={() => settingsDialog.showModal()}><Settings2 size={18} /><span>Settings</span></button>
    <div class="rail-footer"><span class="status-dot" class:connected={ready} class:failed={Boolean(startupError)}></span><span>{ready ? 'Chemical connected' : startupError ? 'Connection unavailable' : 'Initializing Chemical'}</span></div>
  </aside>

  <main class="main-content">
    <header class="topbar">
      <div class="breadcrumb"><span>Workspace</span><ChevronRight size={14} /><strong>{browsing ? 'Browser' : view === 'home' ? 'Explore' : view === 'bookmarks' ? 'Bookmarks' : 'History'}</strong></div>
      <div class="topbar-right"><span class="version">CHEMICAL / 3.3</span><button class="icon-button mobile-settings" onclick={() => settingsDialog.showModal()} aria-label="Settings"><Settings2 size={18} /></button><span class="profile-mark" aria-label="Your local workspace">El</span></div>
    </header>

    {#if browsing}
      <div class="browser-toolbar">
        <div class="browser-actions">
          <button class="icon-button" disabled={!canBack} onclick={() => move('back')} title="Go back" aria-label="Go back"><ArrowLeft size={19} /></button>
          <button class="icon-button" disabled={!canForward} onclick={() => move('forward')} title="Go forward" aria-label="Go forward"><ArrowRight size={19} /></button>
          <button class="icon-button" onclick={reload} title="Reload" aria-label="Reload"><RotateCw size={18} class={loading ? 'spin' : ''} /></button>
          <button class="icon-button" onclick={() => goHome()} title="Home" aria-label="Return home"><Home size={18} /></button>
        </div>
        <form class="browser-address" onsubmit={(event) => { event.preventDefault(); navigate(); }}>
          <Globe2 size={16} />
          <input bind:this={inputEl} bind:value={address} aria-label="Website address or search" spellcheck="false" autocapitalize="off" autocomplete="off" />
          <button type="submit" class="icon-button" aria-label="Open address"><ArrowRight size={17} /></button>
        </form>
        <button class="icon-button bookmark-action" class:saved={isBookmarked} onclick={toggleBookmark} aria-label={isBookmarked ? 'Remove bookmark' : 'Bookmark this page'} title="Bookmark this page"><Star size={19} fill={isBookmarked ? 'currentColor' : 'none'} /></button>
        <button class="icon-button fullscreen-action" onclick={() => frame?.fullscreen()?.catch(() => notify('Fullscreen is not available here.'))} title="Fullscreen" aria-label="Fullscreen"><Maximize2 size={18} /></button>
      </div>
      {#if error}<div class="notice error" role="alert"><Info size={16} />{error}</div>{/if}
      {#if slow}<div class="notice warning" role="status"><Info size={16} /><span>This page is taking a while. Some sites do not work through a proxy. Check your connection or try another site.</span><button onclick={reload}>Retry</button><button class="icon-button" onclick={() => slow = false} aria-label="Dismiss"><X size={16} /></button></div>{/if}
      <section class="browser-stage" aria-label="Proxied website" aria-busy={loading}>
        {#if loading}<div class="load-progress"></div><div class="loading-label" role="status"><LoaderCircle size={14} class="spin" /> Opening {hostname(currentUrl)}…</div>{/if}
        <Frame bind:chemical bind:ready bind:this={frame} src={initialSrc} trackHistory={false} class="proxy-frame" title="Proxied website" onchange={changed} ontitle={titleChanged} onload={loaded} linkhandler={(url) => navigate(String(url))} />
      </section>
      <div class="browser-status"><span><span class="status-dot connected"></span> Browsing with ChemicalJS</span><span>Not a VPN · use websites you trust</span></div>
    {:else}
      <div class="workspace-body">
        {#if view === 'home'}
          <div class="intro-eyebrow"><span class="tiny-orbit" aria-hidden="true"></span> A DIFFERENT WAY TO BROWSE</div>
          <section class="hero">
            <h1>A little more room<br />to <span>explore.</span></h1>
            <p>Your corner of the web, powered by Chemical.<br class="desktop-break" /> Pick a destination. We’ll take it from here.</p>
            <form class="launch-form" onsubmit={(event) => { event.preventDefault(); navigate(); }}>
              <Search size={21} strokeWidth={1.7} />
              <input bind:this={inputEl} bind:value={address} placeholder="Enter a URL or search the web" aria-label="Enter a URL or search the web" autocomplete="off" spellcheck="false" autocapitalize="off" />
              <span class="keyboard-hint"><Command size={12} /> K</span>
              <button type="submit" class="launch-button" aria-label="Open website or search" disabled={!ready}><span>Go</span><ArrowUpRight size={19} /></button>
            </form>
            {#if error}<p class="input-error" role="alert">{error}</p>{/if}
            <div class="search-meta"><span><span class="status-dot" class:connected={ready} class:failed={Boolean(startupError)}></span>{status}</span><span>Searching with {SEARCH_ENGINES[workspace.searchEngine].name}</span></div>
          </section>
        {:else}
          <div class="page-heading"><span class="intro-eyebrow">YOUR LOCAL WORKSPACE</span><h1>{view === 'bookmarks' ? 'Good places. Saved.' : 'Where you’ve been.'}</h1><p>{view === 'bookmarks' ? 'Keep the websites you come back to close by.' : 'Your recent visits, saved only in this browser.'}</p></div>
        {/if}

        {#if startupError}<div class="notice error connection-notice" role="alert"><Info size={19} /><div><strong>Let’s check the connection.</strong><p>{startupError}</p></div><button onclick={() => location.reload()} aria-label="Reload proxy"><RotateCw size={17} /></button></div>{/if}
        {#if storageDenied}<div class="notice warning" role="status">Browser storage is unavailable. Changes will not persist after you close this page.</div>{/if}

        {#if view === 'home' || view === 'bookmarks'}
          <section class="bookmarks-section">
            <div class="section-heading"><h2>{view === 'home' ? 'Your launchpad' : 'Bookmarks'}<span>{workspace.bookmarks.length.toString().padStart(2, '0')}</span></h2><button class="text-button" onclick={showBookmarkDialog}><Plus size={15} />Add shortcut</button></div>
            <div class="shortcut-grid">
              {#each workspace.bookmarks as bookmark, index (bookmark.url)}
                <article class="shortcut-card">
                  <button class="shortcut-open" onclick={() => navigate(bookmark.url)} disabled={!ready} aria-label={`Open ${bookmark.title}`}>
                    <div class="shortcut-top"><span class="site-letter {bookmark.color}">{bookmark.letter}</span><ArrowUpRight size={16} /></div>
                    <strong>{bookmark.title}</strong><span class="shortcut-domain">{hostname(bookmark.url)}</span>
                    <span class="shortcut-number">{(index + 1).toString().padStart(2, '0')}</span>
                  </button>
                  {#if view === 'bookmarks'}<button class="remove-bookmark" onclick={() => { workspace.bookmarks = workspace.bookmarks.filter((item) => item.url !== bookmark.url); }} aria-label={`Remove ${bookmark.title}`} title="Remove bookmark"><X size={14} /></button>{/if}
                </article>
              {/each}
              {#if !workspace.bookmarks.length}<button class="empty-bookmark" onclick={showBookmarkDialog}><Plus size={24} /><span>Add your first bookmark</span></button>{/if}
            </div>
          </section>
        {/if}

        {#if view === 'home' || view === 'history'}
          <section class="recent-section">
            <div class="section-heading"><h2>Recently explored</h2>{#if view === 'home' && workspace.history.length}<button class="text-button" onclick={() => view = 'history'}>View all<ArrowRight size={14} /></button>{:else if view === 'history' && workspace.history.length}<button class="text-button danger-text" onclick={clearHistory}><Trash2 size={14} />Clear history</button>{:else}<span class="small-meta">LOCAL TO THIS DEVICE</span>{/if}</div>
            {#if workspace.history.length}
              <div class="history-list">
                {#each (view === 'home' ? workspace.history.slice(0, 3) : workspace.history) as entry (entry.url)}
                  <div class="history-item"><button class="history-open" onclick={() => navigate(entry.url)} disabled={!ready}><span class="history-icon"><Globe2 size={17} /></span><span class="history-text"><strong>{entry.title}</strong><span>{hostname(entry.url)}</span></span><time>{relativeTime(entry.timestamp)}</time><ArrowUpRight size={16} /></button>{#if view === 'history'}<button class="icon-button" onclick={() => workspace.history = workspace.history.filter((item) => item.url !== entry.url)} aria-label={`Remove visit to ${entry.title}`}><X size={14} /></button>{/if}</div>
                {/each}
              </div>
            {:else}
              <div class="empty-history"><span class="history-icon"><Clock3 size={20} /></span><div><strong>A fresh start.</strong><p>Your next discovery will show up here.</p></div><span class="empty-line" aria-hidden="true"></span></div>
            {/if}
          </section>
        {/if}

        {#if view === 'home'}
          <section class="info-banner"><span class="info-symbol"><ShieldCheck size={23} strokeWidth={1.5} /></span><div><h3>Built on good chemistry.</h3><p>Scramjet handles the pages. Chemical brings it all together.</p></div><a href="https://chemicaljs.github.io/" target="_blank" rel="noopener noreferrer">Meet Chemical<ArrowUpRight size={16} /></a></section>
        {/if}
        <footer class="workspace-footer"><span>ELEMENT <span class="footer-divider">/</span> AN OPEN-SOURCE WORKSPACE</span><button onclick={() => settingsDialog.showModal()}><Info size={13} />About & privacy</button></footer>
      </div>
    {/if}
  </main>
</div>

<dialog bind:this={settingsDialog} class="panel-dialog" onclose={() => {}}>
  <div class="dialog-header"><div><span class="intro-eyebrow">MAKE IT YOURS</span><h2>Workspace settings</h2></div><button class="icon-button" onclick={() => settingsDialog.close()} aria-label="Close settings"><X size={20} /></button></div>
  <div class="setting-row"><label for="search-engine">Search engine<span>Used when you enter a search instead of a URL.</span></label><select id="search-engine" bind:value={workspace.searchEngine}>{#each Object.entries(SEARCH_ENGINES) as [key, engine]}<option value={key}>{engine.name}</option>{/each}</select></div>
  <div class="setting-row"><div><strong>Recent history</strong><p>Clear locally saved visits. Bookmarks stay.</p></div><button class="secondary-button" onclick={clearHistory}>Clear history</button></div>
  <div class="setting-row"><div><strong>Proxy site storage</strong><p>Attempt to clear cookies stored by Scramjet and page caches. Open database connections can prevent a full reset.</p></div><button class="secondary-button" onclick={clearSiteData}>Clear site storage</button></div>
  <div class="about-note"><ShieldCheck size={20} /><div><strong>A web proxy, not a privacy guarantee.</strong><p>Websites are fetched through the server running Element. Its operator and destination sites may see your activity. Only browse sites you trust; avoid entering sensitive information. Bookmarks and recent visits are stored in this browser.</p><p>Some logins, media, DRM and anti-bot checks may not work. To fully erase proxy cookies, clear all site data using your browser settings.</p></div></div>
  <div class="dialog-bottom"><span>Element 1.0 / ChemicalJS 3.3.0</span><a href="https://chemicaljs.github.io/" target="_blank" rel="noopener noreferrer">Documentation<ExternalLink size={13} /></a></div>
</dialog>

<dialog bind:this={bookmarkDialog} class="panel-dialog bookmark-dialog">
  <form onsubmit={saveBookmark}>
    <div class="dialog-header"><div><span class="intro-eyebrow">KEEP IT CLOSE</span><h2>Add a bookmark</h2></div><button type="button" class="icon-button" onclick={() => bookmarkDialog.close()} aria-label="Close bookmark dialog"><X size={20} /></button></div>
    <label class="field-label" for="bookmark-title">Name</label><input class="dialog-input" id="bookmark-title" bind:value={bookmarkTitle} placeholder="My favorite website" maxlength="120" required />
    <label class="field-label" for="bookmark-url">Website address</label><input class="dialog-input" id="bookmark-url" bind:value={bookmarkURL} placeholder="https://example.com" spellcheck="false" autocapitalize="off" required />
    {#if bookmarkError}<p class="input-error" role="alert">{bookmarkError}</p>{/if}
    <div class="dialog-form-actions"><button type="button" class="secondary-button" onclick={() => bookmarkDialog.close()}>Cancel</button><button class="primary-button" type="submit">Save bookmark<Bookmark size={16} /></button></div>
  </form>
</dialog>

{#if toast}<div class="toast" role="status"><span class="status-dot connected"></span>{toast}<button class="icon-button" onclick={() => toast = ''} aria-label="Dismiss notification"><X size={14} /></button></div>{/if}
