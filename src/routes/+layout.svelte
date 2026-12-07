<script>
  import '$lib/styles/base.css';
  import { page } from '$app/state';
  import Header from '$lib/components/Header.svelte';
  import OverlayPanel from '$lib/components/OverlayPanel.svelte';
  import FindOverlay from '$lib/components/FindOverlay.svelte';
  import { ui } from '$lib/state/ui.svelte.js';
  import { SITE_NAME, SITE_DESCRIPTION, SITE_URL, LANDING_ENABLED } from '$lib/site.js';

  /** @type {{ children: import('svelte').Snippet }} */
  let { children } = $props();

  let isLanding = $derived(LANDING_ENABLED && page.url.pathname === '/');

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
    if (k === 'f') {
      e.preventDefault();
      ui.openFind();
    } else if (k === 'm') {
      if (window.innerWidth < 768) {
        e.preventDefault();
        ui.toggleMenu();
      }
    } else if (e.key === 'Escape') {
      ui.closeAll();
    } else if (k === '?') {
      e.preventDefault();
      ui.openFind();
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
  <meta property="og:image" content={`${SITE_URL}/RYL.png`} />
  <meta name="twitter:card" content="summary" />
</svelte:head>

<svelte:window onkeydown={onKeydown} />

<div class="header-wrapper">
  <input
    id="nojs-nav-toggle"
    class="nojs-nav-toggle"
    type="checkbox"
    aria-hidden="true"
    tabindex="-1"
  />

  {#if isLanding}
    <Header />
    <OverlayPanel />
    <div class="page-content page-content--landing">
      {@render children()}
    </div>
  {:else}
    <div class="site-frame">
      <div class="site-grid content-grid">
        <Header />
        <OverlayPanel />
        <div class="site-main">
          {@render children()}
        </div>
      </div>
    </div>
  {/if}
</div>

<FindOverlay />

<style>
  .header-wrapper {
    display: contents;
  }

  .nojs-nav-toggle {
    position: absolute;
    opacity: 0;
    pointer-events: none;
    width: 0;
    height: 0;
  }

  .site-grid {
    min-height: 100vh;
    min-height: 100dvh;
    grid-template-rows: 1fr;
  }

  .site-main {
    grid-column: 1 / -1;
    grid-row: 1;
    min-width: 0;
  }

  :where(.site-main) > :global(main) {
    grid-column: 1 / -1;
  }

  @media (min-width: 768px) {
    .site-main {
      grid-column: 4 / -1;
      grid-row: 1;
    }
  }

  .page-content {
    display: flex;
    flex-direction: column;
    flex: 1 0 auto;
  }

  .page-content--landing {
    height: calc(100vh - var(--header-height));
    height: calc(100dvh - var(--header-height));
    min-height: 0;
    overflow: hidden;
  }

  /* --- no-JS menu wiring ------------------------------------------------ */
  :global(html:not(.js) .js-only) {
    display: none !important;
  }

  :global(.nojs-only) {
    display: none;
  }

  :global(html:not(.js) .nojs-only) {
    display: inline-flex;
  }

  :global(#nojs-nav-toggle:checked ~ * .overlay-panel),
  :global(#nojs-nav-toggle:checked ~ .overlay-panel) {
    display: block;
  }

  :global(#nojs-nav-toggle:checked ~ * .header__nojs-menu-label--open) {
    display: none;
  }

  :global(#nojs-nav-toggle:checked ~ * .header__nojs-menu-label--close) {
    display: inline;
  }
</style>
