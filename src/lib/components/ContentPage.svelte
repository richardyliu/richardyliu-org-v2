<script>
  import PageSidebar from './PageSidebar.svelte';

  /**
   * Shared inner-grid page container mounted inside `.site-main`.
   *
   * Renders an optional page header (`title`) left-aligned to inner col 1
   * (= outer col 4, the 2nd vertical architectural line), registers `sections`
   * for the left sidebar submenu via `<PageSidebar />`, and mounts page modules
   * inside the 6-col (mobile) / 12-col (desktop) inner grid.
   *
   * @type {{
   *   sections?: { id: string, label: string }[],
   *   title?: string,
   *   children: import('svelte').Snippet
   * }}
   */
  let { sections = [], title = '', children } = $props();
</script>

<main class="content-page">
  {#if title}
    <header class="content-page__header">
      <h1 class="content-page__title">{title}</h1>
    </header>
  {/if}

  {#if sections.length}
    <PageSidebar {sections} />
  {/if}

  <div class="content-page__modules">
    {@render children()}
  </div>
</main>

<style>
  .content-page {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    column-gap: 0;
    align-content: start;
    min-width: 0;
  }

  .content-page__header {
    grid-column: 1 / -1;
    margin-bottom: var(--space-5);
  }

  .content-page__title {
    margin: 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-h1);
    line-height: var(--line-height-display);
    letter-spacing: var(--tracking-display);
    font-weight: 400;
  }

  .content-page__modules {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    column-gap: 0;
    row-gap: var(--section-gap);
    min-width: 0;
  }

  :where(.content-page__modules) > :global(*) {
    grid-column: 1 / -1;
  }

  @media (min-width: 768px) {
    .content-page {
      grid-template-columns: repeat(12, minmax(0, 1fr));
    }

    .content-page__header {
      grid-column: 1 / span 9;
      margin-bottom: var(--space-6);
    }

    .content-page__modules {
      grid-template-columns: repeat(12, minmax(0, 1fr));
    }
  }
</style>
