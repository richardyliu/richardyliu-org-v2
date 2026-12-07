<script>
  import { page } from '$app/state';
  import BrandMark from './BrandMark.svelte';
  import FindTrigger from './FindTrigger.svelte';
  import { ui } from '$lib/state/ui.svelte.js';
  import { NAV, LEGAL_ROWS } from '$lib/site.js';
  import { nextPinState } from '$lib/header-pin.js';

  const SOCIAL_LINKS = LEGAL_ROWS.flat();

  let currentTop = $derived('/' + (page.url.pathname.split('/').filter(Boolean)[0] ?? ''));
  let normalizedPath = $derived(
    page.url.pathname.length > 1 ? page.url.pathname.replace(/\/+$/, '') : '/'
  );
  let activeSections = $derived(ui.sectionsFor(normalizedPath));
  let activeSection = $derived(ui.activeSectionId || activeSections[0]?.id || '');

  function handleNavClick(/** @type {MouseEvent} */ e, /** @type {string} */ href) {
    const itemSections = ui.sectionsFor(href);
    if (normalizedPath === href && itemSections.length > 0) {
      e.preventDefault();
      ui.toggleSubmenu();
    } else {
      ui.submenuExpanded = true;
    }
  }

  let lastY = 0;

  /**
   * Mobile header hide-on-scroll-down / show-on-scroll-up via `nextPinState`.
   */
  function onScroll() {
    const next = nextPinState({ y: window.scrollY, lastY, pinned: ui.headerPinned });
    ui.headerPinned = next.pinned;
    lastY = next.lastY;
  }

  $effect(() => {
    lastY = window.scrollY;
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  });
</script>

<header
  class="header"
  class:header--pinned={ui.headerPinned || ui.menuOpen}
  class:header--open={ui.menuOpen}
>
  <div class="header__sidebar">
    <a href="/" class="header__brand" aria-label="Richard Liu — home">
      <BrandMark variant="full" />
    </a>

    <nav class="header__nav" aria-label="Primary">
      {#each NAV as item (item.href)}
        {@const isCurrent = currentTop === item.href}
        {@const isNestedWithSections =
          isCurrent && normalizedPath !== item.href && activeSections.length > 0}
        {@const itemSections = isNestedWithSections ? activeSections : ui.sectionsFor(item.href)}
        {@const sectionBaseHref = isNestedWithSections ? normalizedPath : item.href}
        {@const hasSubmenu = itemSections.length > 0}
        {@const isExpanded =
          isCurrent && (normalizedPath === item.href || isNestedWithSections) && hasSubmenu && ui.submenuExpanded}
        <div class="header__nav-group">
          <a
            href={item.href}
            class="header__nav-link type-nav"
            class:header__nav-link--active={isCurrent}
            aria-current={isCurrent ? 'page' : undefined}
            aria-expanded={isCurrent && normalizedPath === item.href && hasSubmenu ? ui.submenuExpanded : undefined}
            onclick={(e) => handleNavClick(e, item.href)}
          >
            <span class="header__nav-indicator" aria-hidden="true"></span>
            <span>{item.label}</span>
          </a>

          {#if hasSubmenu}
            <div
              class="header__submenu-wrap"
              class:header__submenu-wrap--open={isExpanded}
              aria-hidden={!isExpanded}
            >
              <div class="header__submenu-clip">
                <ol class="header__submenu" aria-label={`${item.label} sections`}>
                  {#each itemSections as section, i (section.id)}
                    <li class="header__submenu-item" style={`--i: ${i};`}>
                      <a
                        class="header__sublink"
                        class:header__sublink--active={isCurrent && activeSection === section.id}
                        href={`${sectionBaseHref}#${section.id}`}
                        tabindex={isExpanded ? 0 : -1}
                        onclick={(e) => {
                          if (normalizedPath === sectionBaseHref) {
                            e.preventDefault();
                            ui.jumpToSection(section.id);
                          }
                        }}
                      >
                        <span class="header__sublink-marker type-tabular" aria-hidden="true"
                          >{String(i + 1).padStart(2, '0')}</span
                        >
                        <span>{section.label}</span>
                      </a>
                    </li>
                  {/each}
                </ol>
              </div>
            </div>
          {/if}
        </div>
      {/each}
    </nav>

    <div class="header__social" aria-label="Elsewhere">
      {#each SOCIAL_LINKS as link (link.href)}
        <a
          href={link.href}
          class="header__social-link"
          target={link.external ? '_blank' : undefined}
          rel={link.external ? 'noreferrer noopener' : undefined}
        >
          {link.label}
        </a>
      {/each}
    </div>

    <div class="header__find">
      <FindTrigger variant="sidebar" />
    </div>
  </div>

  <div class="header__mobile-actions">
    <FindTrigger variant="mobile" />

    <button
      class="header__menu-btn js-only"
      type="button"
      aria-label="Open menu"
      aria-expanded={ui.menuOpen}
      aria-controls="main-nav-panel"
      aria-hidden={ui.menuOpen ? 'true' : undefined}
      tabindex={ui.menuOpen ? -1 : undefined}
      onclick={() => ui.toggleMenu()}
    >
      Menu
    </button>

    <label for="nojs-nav-toggle" class="header__nojs-menu nojs-only">
      <span class="header__nojs-menu-label header__nojs-menu-label--open">Menu</span>
      <span class="header__nojs-menu-label header__nojs-menu-label--close">Close</span>
    </label>
  </div>
</header>

<style>
  /* Mobile (<768px): fixed 64px top bar with hide-on-scroll-down / show-on-scroll-up */
  .header {
    position: fixed;
    top: calc(var(--header-height) * -1);
    left: 0;
    right: 0;
    z-index: var(--z-index-overlay);
    height: var(--header-height);
    padding-inline: var(--container-padding);
    background: var(--color-background);
    color: var(--color-text-primary);
    display: flex;
    align-items: center;
    justify-content: space-between;
    transition: top 0.22s var(--ease-emphasized);
    will-change: top;
  }

  .header--pinned {
    top: 0;
  }

  @media (prefers-reduced-motion: reduce) {
    .header {
      transition: none;
    }
  }

  .header__sidebar {
    display: flex;
    align-items: center;
  }

  .header__brand {
    display: inline-flex;
    align-items: center;
    color: inherit;
    text-decoration: none;
  }

  .header__nav,
  .header__social,
  .header__find {
    display: none;
  }

  .header__mobile-actions {
    display: inline-flex;
    align-items: center;
    gap: 16px;
  }

  .header__menu-btn,
  .header__nojs-menu {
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
    transition: color 0.15s ease;
  }

  .header__menu-btn:hover,
  .header__menu-btn:focus-visible,
  .header__nojs-menu:hover,
  .header__nojs-menu:focus-visible {
    color: var(--color-accent);
  }

  .header__nojs-menu-label--close {
    display: none;
  }

  /* Desktop (>=768px): Cognition sticky left sidebar in cols 1–3 */
  @media (min-width: 768px) {
    .header {
      position: sticky;
      grid-column: 1 / span 3;
      grid-row: 1;
      align-self: start;
      margin-top: calc(var(--spacing-section) + var(--page-margin-top));
      top: calc(var(--spacing-section) + var(--page-margin-top));
      transform: translateY(-64px);
      margin-left: calc(var(--sidebar-offset) * -1);
      z-index: var(--z-index-header);
      left: auto;
      right: auto;
      height: auto;
      min-height: 0;
      max-height: calc(100dvh - 160px);
      overflow-y: auto;
      padding-inline: 0;
      background: transparent;
      display: block;
      transition: none;
      will-change: auto;
    }

    .header--pinned {
      top: calc(var(--spacing-section) + var(--page-margin-top));
    }

    .header__mobile-actions {
      display: none;
    }

    .header__sidebar {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
    }

    .header__brand {
      display: none;
    }

    .header__nav {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      margin-top: 40px;
    }

    .header__nav-group {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
    }

    .header__submenu-wrap {
      display: grid;
      grid-template-rows: 0fr;
      opacity: 0;
      pointer-events: none;
      transition:
        grid-template-rows 0.38s var(--ease-emphasized),
        opacity 0.24s ease;
    }

    .header__submenu-wrap--open {
      grid-template-rows: 1fr;
      opacity: 1;
      pointer-events: auto;
    }

    .header__submenu-clip {
      overflow: hidden;
      min-height: 0;
    }

    .header__submenu {
      list-style: none;
      margin: 0;
      padding: 5px 12px 9px calc(var(--sidebar-offset) + 12px);
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 3px;
    }

    .header__submenu-item {
      margin: 0;
      opacity: 0;
      transform: translateY(-5px);
      transition:
        opacity 0.2s ease,
        transform 0.34s var(--ease-emphasized);
    }

    .header__submenu-wrap--open .header__submenu-item {
      opacity: 1;
      transform: translateY(0);
      transition-delay: calc(var(--i, 0) * 35ms + 30ms);
    }

    .header__sublink {
      display: inline-flex;
      align-items: baseline;
      gap: 6px;
      padding: 1px 0;
      font-family: var(--font-family-sans);
      font-size: 12px;
      line-height: 1.45;
      color: var(--color-text-secondary);
      text-decoration: none;
      transition: color 0.18s ease, transform 0.18s var(--ease-emphasized);
    }

    .header__sublink:hover {
      transform: translateX(2px);
    }

    .header__sublink-marker {
      font-size: var(--font-size-index);
      opacity: 0.78;
      transition: opacity 0.18s ease;
    }

    .header__sublink--active,
    .header__sublink:hover,
    .header__sublink:focus-visible {
      color: var(--color-accent);
    }

    .header__sublink--active .header__sublink-marker {
      opacity: 1;
    }

    .header__nav-link {
      display: flex;
      align-items: center;
      gap: 10px;
      padding-block: 1px;
      color: var(--color-text-primary);
      text-decoration: none;
      transition: color 0.2s ease;
    }

    .header__nav-indicator {
      width: 8px;
      height: 12px;
      flex-shrink: 0;
      display: inline-flex;
      align-items: center;
      justify-content: flex-start;
    }

    .header__nav-indicator::before {
      content: '';
      display: block;
      width: 2px;
      height: 12px;
      background: var(--color-accent);
      opacity: 0;
      transform: scaleY(0.35);
      transform-origin: center;
      transition:
        opacity 0.24s var(--ease-emphasized),
        transform 0.3s var(--ease-emphasized);
    }

    .header__nav-link--active {
      color: var(--color-accent);
    }

    .header__nav-link--active .header__nav-indicator::before {
      opacity: 1;
      transform: scaleY(1);
    }

    .header__nav-link:hover,
    .header__nav-link:focus-visible {
      color: var(--color-accent);
    }

    .header__social {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
      margin-left: var(--sidebar-offset);
      margin-top: 24px;
    }

    .header__social-link {
      padding: 1px 0;
      font-family: var(--font-family-sans);
      font-size: var(--font-size-small);
      line-height: 1.45;
      color: var(--color-text-secondary);
      text-decoration: none;
      transition: color 0.18s ease;
    }

    .header__social-link:hover,
    .header__social-link:focus-visible {
      color: var(--color-accent);
    }

    .header__find {
      display: block;
      margin-left: var(--sidebar-offset);
      margin-top: 20px;
    }

    @media (prefers-reduced-motion: reduce) {
      .header__submenu-wrap,
      .header__submenu-item,
      .header__sublink,
      .header__nav-indicator::before {
        transition: none;
        transition-delay: 0ms;
      }
    }
  }
</style>
