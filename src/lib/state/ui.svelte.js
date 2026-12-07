/** @typedef {{ id: string, label: string }} PageSection */

/** @type {Record<string, PageSection[]>} */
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
  headerPinned = $state(true);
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
}

export const ui = new UiState();
