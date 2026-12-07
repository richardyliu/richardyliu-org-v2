<script>
  import { page } from '$app/state';
  import BrandMark from './BrandMark.svelte';
  import FindTrigger from './FindTrigger.svelte';
  import { ui } from '$lib/state/ui.svelte.js';
  import { NAV, LEGAL_ROWS } from '$lib/site.js';

  const SOCIAL_LINKS = LEGAL_ROWS.flat();

  let currentTop = $derived('/' + (page.url.pathname.split('/').filter(Boolean)[0] ?? ''));
  let normalizedPath = $derived(
    page.url.pathname.length > 1 ? page.url.pathname.replace(/\/+$/, '') : '/'
  );
  let activeSections = $derived(ui.sectionsFor(normalizedPath));
  let activeSection = $derived(ui.activeSectionId || activeSections[0]?.id || '');
</script>

<nav
  id="main-nav-panel"
  class="overlay-panel"
  class:overlay-panel--open={ui.menuOpen}
  aria-label="Main navigation"
>
  <div class="overlay-panel__topbar">
    <a
      href="/"
      class="overlay-panel__brand"
      aria-label="Richard Liu — home"
      onclick={() => ui.closeMenu()}
    >
      <BrandMark variant="full" />
    </a>

    <button
      class="overlay-panel__close js-only"
      type="button"
      aria-label="Close menu"
      onclick={() => ui.closeMenu()}
    >
      Close
    </button>

    <label for="nojs-nav-toggle" class="overlay-panel__close nojs-only">
      Close
    </label>
  </div>

  <div class="overlay-panel__list">
    {#each NAV as item (item.href)}
      <a
        class="overlay-panel__link type-nav-mobile"
        class:overlay-panel__link--active={currentTop === item.href}
        href={item.href}
        aria-current={currentTop === item.href ? 'page' : undefined}
        onclick={() => ui.closeMenu()}
      >
        <span>{item.label}</span>
      </a>
      {#if item.sub}
        {#each item.sub as sub (sub.href)}
          <a
            class="overlay-panel__link overlay-panel__link--sub type-nav-mobile"
            href={sub.href}
            onclick={() => ui.closeMenu()}
          >
            <span>{sub.label}</span>
          </a>
        {/each}
      {:else if currentTop === item.href && normalizedPath === item.href && activeSections.length > 0}
        <div class="overlay-panel__sections">
          {#each activeSections as section, i (section.id)}
            <a
              class="overlay-panel__sublink"
              class:overlay-panel__sublink--active={activeSection === section.id}
              href={`#${section.id}`}
              onclick={(e) => {
                e.preventDefault();
                ui.closeMenu();
                ui.jumpToSection(section.id);
              }}
            >
              <span class="overlay-panel__sublink-marker type-tabular" aria-hidden="true"
                >{String(i + 1).padStart(2, '0')}</span
              >
              <span>{section.label}</span>
            </a>
          {/each}
        </div>
      {/if}
    {/each}

    <div class="overlay-panel__social" aria-label="Elsewhere">
      {#each SOCIAL_LINKS as link (link.href)}
        <a
          class="overlay-panel__social-link"
          href={link.href}
          target={link.external ? '_blank' : undefined}
          rel={link.external ? 'noreferrer noopener' : undefined}
          onclick={() => ui.closeMenu()}
        >
          {link.label}
        </a>
      {/each}
    </div>

    <div class="overlay-panel__find">
      <FindTrigger variant="menu" />
    </div>
  </div>
</nav>

<style>
  .overlay-panel {
    display: none;
    position: fixed;
    inset: 0;
    z-index: var(--z-index-modal);
    background: var(--color-background);
    color: var(--color-text-primary);
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .overlay-panel--open {
    display: block;
  }

  .overlay-panel__topbar {
    height: var(--header-height);
    padding-inline: var(--container-padding);
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .overlay-panel__brand {
    display: inline-flex;
    align-items: center;
    color: inherit;
    text-decoration: none;
  }

  .overlay-panel__close {
    appearance: none;
    border: 0;
    background: transparent;
    padding: 0;
    margin: 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-nav);
    font-weight: 400;
    line-height: var(--line-height-nav);
    color: var(--color-text-primary);
    cursor: pointer;
    transition: opacity 0.15s ease;
  }

  .overlay-panel__close:active,
  .overlay-panel__close:focus-visible {
    color: var(--color-text-primary);
    opacity: 0.7;
  }

  .overlay-panel__list {
    padding: 20px var(--container-padding) 40px;
    display: flex;
    flex-direction: column;
  }

  .overlay-panel__link {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 0;
    border-bottom: 1px solid var(--color-border);
    color: var(--color-text-primary);
    text-decoration: none;
    transition: color 0.15s ease;
  }

  .overlay-panel__link--sub {
    padding-left: 16px;
  }

  .overlay-panel__sections {
    display: flex;
    flex-direction: column;
    padding: 8px 0 10px 16px;
    border-bottom: 1px solid var(--color-border);
    gap: 6px;
  }

  .overlay-panel__sublink {
    display: inline-flex;
    align-items: baseline;
    gap: 8px;
    padding: 4px 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-body);
    line-height: 1.4;
    color: var(--color-text-secondary);
    text-decoration: none;
    transition: color 0.15s ease;
  }

  .overlay-panel__sublink-marker {
    font-size: var(--font-size-x-small);
    opacity: 0.78;
  }

  .overlay-panel__sublink--active,
  .overlay-panel__sublink:hover,
  .overlay-panel__sublink:focus-visible {
    color: var(--color-accent);
  }

  .overlay-panel__link--active,
  .overlay-panel__link:hover,
  .overlay-panel__link:focus-visible {
    color: var(--color-accent);
  }

  .overlay-panel__social {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 20px;
    margin-top: 20px;
    padding: 12px 0;
    border-bottom: 1px solid var(--color-border);
  }

  .overlay-panel__social-link {
    font-family: var(--font-family-sans);
    font-size: var(--font-size-body);
    line-height: 1.4;
    color: var(--color-text-secondary);
    text-decoration: none;
    transition: color 0.15s ease;
  }

  .overlay-panel__social-link:hover,
  .overlay-panel__social-link:focus-visible {
    color: var(--color-accent);
  }

  .overlay-panel__find {
    display: block;
  }

  @media (min-width: 768px) {
    .overlay-panel,
    .overlay-panel--open {
      display: none;
    }
  }
</style>
