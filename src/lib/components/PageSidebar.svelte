<script>
  import { page } from '$app/state';
  import { ui } from '$lib/state/ui.svelte.js';

  /**
   * Headless page-section controller.
   *
   * Registers the active page's `sections` into shared `ui` state keyed by
   * normalized pathname so the left sidebar (`Header.svelte`) and mobile menu
   * (`OverlayPanel.svelte`) can animate submenus smoothly in lockstep across
   * route changes, while tracking the visible section via `IntersectionObserver`
   * and keeping `1–9` keyboard jump shortcuts active.
   *
   * @type {{ sections: { id: string, label: string }[] }}
   */
  let { sections } = $props();

  let normalizedPath = $derived(
    page.url.pathname.length > 1 ? page.url.pathname.replace(/\/+$/, '') : '/'
  );

  function onKeydown(/** @type {KeyboardEvent} */ e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = /** @type {HTMLElement | null} */ (e.target);
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    const n = Number(e.key);
    if (!Number.isInteger(n) || n < 1 || n > sections.length) return;
    e.preventDefault();
    ui.jumpToSection(sections[n - 1].id);
  }

  $effect(() => {
    ui.registerPageSections(normalizedPath, sections);
  });

  $effect(() => {
    const els = sections
      .map((s) => document.getElementById(s.id))
      .filter((el) => el !== null);
    if (!els.length) return;

    const io = new IntersectionObserver(
      (records) => {
        const visible = records
          .filter((r) => r.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target?.id) ui.activeSectionId = visible[0].target.id;
      },
      { rootMargin: '-68px 0px -60% 0px', threshold: 0 }
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  });
</script>

<svelte:window onkeydown={onKeydown} />
