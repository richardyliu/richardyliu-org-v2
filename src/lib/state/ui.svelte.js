/**
 * Shared chrome state: the menu overlay, the Find overlay, and whether the
 * header is currently pinned.
 *
 * A module-level rune object rather than a store because these are read from
 * markup in several sibling components and never need subscription plumbing.
 * Menu and Find are mutually exclusive — opening either closes the other, which
 * is enforced here instead of at each call site.
 */

/** @typedef {{ id: string, label: string }} PageSection */

/**
 * Canonical section map for top-level routes so each sidebar submenu stays
 * mounted in the DOM and can smoothly fold/unfold in lockstep during route
 * transitions (no mount/unmount snap). Pages still sync via `registerPageSections`.
 *
 * @type {Record<string, PageSection[]>}
 */
const DEFAULT_SECTIONS = {
  '/': [
    { id: 'now', label: 'About' },
    { id: 'probing', label: 'Interests' }
  ],
  '/research': [{ id: 'posts', label: 'Posts' }],
  '/building': [
    { id: 'overview', label: 'Overview' },
    { id: 'builds', label: 'Builds' }
  ],
  '/reading': [
    { id: 'recent', label: 'Recent' },
    { id: 'all-reading', label: 'All Reading' },
    { id: 'articles', label: 'Articles' }
  ],
  '/investing': [{ id: 'companies', label: 'Companies' }]
};

class UiState {
  menuOpen = $state(false);
  findOpen = $state(false);
  /** True while the mobile header is showing; false once it has slid away. */
  headerPinned = $state(true);
  /** Per-route sections cached for smooth accordion transitions. */
  sectionsByPath = $state(/** @type {Record<string, PageSection[]>} */ ({ ...DEFAULT_SECTIONS }));
  activeSectionId = $state('');
  submenuExpanded = $state(true);

  /** @param {string} path */
  sectionsFor(path) {
    return this.sectionsByPath[path] ?? [];
  }

  /**
   * @param {string} path
   * @param {PageSection[]} sections
   */
  registerPageSections(path, sections) {
    this.sectionsByPath[path] = sections;
    this.activeSectionId = sections[0]?.id ?? '';
    this.submenuExpanded = true;
  }

  toggleSubmenu() {
    this.submenuExpanded = !this.submenuExpanded;
  }

  jumpToSection(/** @type {string} */ id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    this.activeSectionId = id;
  }

  openMenu() {
    this.findOpen = false;
    this.menuOpen = true;
  }

  closeMenu() {
    this.menuOpen = false;
  }

  toggleMenu() {
    this.menuOpen ? this.closeMenu() : this.openMenu();
  }

  openFind() {
    this.menuOpen = false;
    this.findOpen = true;
  }

  closeFind() {
    this.findOpen = false;
  }

  toggleFind() {
    this.findOpen ? this.closeFind() : this.openFind();
  }

  closeAll() {
    this.menuOpen = false;
    this.findOpen = false;
  }

  get anyOpen() {
    return this.menuOpen || this.findOpen;
  }
}

export const ui = new UiState();
