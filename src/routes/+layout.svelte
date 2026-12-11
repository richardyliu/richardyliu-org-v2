<script>
  import '$lib/styles/base.css';
  import { page } from '$app/state';
  import Header from '$lib/components/Header.svelte';
  import OverlayPanel from '$lib/components/OverlayPanel.svelte';
  import FindOverlay from '$lib/components/FindOverlay.svelte';
  import { ui } from '$lib/state/ui.svelte.js';
  import { SITE_NAME, SITE_DESCRIPTION, SITE_URL } from '$lib/site.js';

  /** @type {{ children: import('svelte').Snippet }} */
  let { children } = $props();

  function onKeydown(/** @type {KeyboardEvent} */ e) {
    const target = /** @type {HTMLElement | null} */ (e.target);
    const typing =
      target && (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable);

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      ui.toggleFind();
      return;
    }
    if (typing || e.metaKey || e.ctrlKey || e.altKey) return;

    const k = e.key.toLowerCase();
    if (k === 'f' || k === '?') {
      e.preventDefault();
      ui.openFind();
    } else if (k === 'm' && window.innerWidth < 768) {
      e.preventDefault();
      ui.toggleMenu();
    } else if (e.key === 'Escape') {
      ui.closeAll();
    }
  }

  $effect(() => {
    void page.url.pathname;
    ui.closeAll();
  });

  $effect(() => {
    document.body.classList.toggle('is-locked', ui.menuOpen);
    return () => document.body.classList.remove('is-locked');
  });
</script>

<svelte:head>
  <title>{page.data.title ? `${page.data.title} | ${SITE_NAME}` : SITE_NAME}</title>
  <meta name="description" content={page.data.description ?? SITE_DESCRIPTION} />
  <meta property="og:title" content={page.data.title ?? SITE_NAME} />
  <meta property="og:description" content={page.data.description ?? SITE_DESCRIPTION} />
  <meta property="og:site_name" content={SITE_NAME} />
  <meta property="og:type" content="website" />
  <meta property="og:image" content={`${SITE_URL}/og.png`} />
  <meta property="og:image:type" content="image/png" />
  <meta property="og:image:width" content="2400" />
  <meta property="og:image:height" content="1260" />
  <meta property="og:image:alt" content={SITE_NAME} />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:image" content={`${SITE_URL}/og.png`} />
</svelte:head>

<svelte:window onkeydown={onKeydown} />

<input
  id="nojs-nav-toggle"
  class="nojs-nav-toggle"
  type="checkbox"
  aria-hidden="true"
  tabindex="-1"
/>

<div class="site-frame">
  <div class="site-grid content-grid">
    <Header />
    <OverlayPanel />
    <div class="site-main">
      {@render children()}
    </div>
  </div>
</div>

<FindOverlay />

<style>
  .site-grid {
    min-height: 100vh;
    min-height: 100dvh;
    grid-template-rows: 1fr;
  }

  .site-main {
    grid-row: 1;
  }

  :where(.site-main) > :global(main) {
    grid-column: 1 / -1;
  }
</style>
