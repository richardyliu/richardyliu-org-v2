<script>
  import ContentPage from '$lib/components/ContentPage.svelte';
  import { reveal } from '$lib/actions/reveal.js';

  /** @type {{ data: { investments: {name: string, description: string, year: number, via: string, url: string}[] } }} */
  let { data } = $props();

  const slugify = (/** @type {string} */ s) =>
    s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  const SECTIONS = [{ id: 'companies', label: 'Companies' }];
</script>

<ContentPage title="Investing" sections={SECTIONS}>
  <section class="investing-section" id="companies">
    <span class="investing-section__index type-index" aria-hidden="true">01</span>

    <div class="section-bar">
      <h2 class="section-bar__heading">
        Companies <span class="investing-section__count type-tabular"
          >[{data.investments.length}]</span
        >
      </h2>
    </div>

    <ul class="portfolio">
      {#each data.investments as inv, i (inv.name)}
        <li
          class="portfolio__row"
          id={slugify(inv.name)}
          data-reveal=""
          use:reveal={{ delay: i * 50 }}
        >
          <span class="portfolio__year type-tabular">{inv.year}</span>
          <span class="portfolio__name">
            {#if inv.url}
              <a class="link" href={inv.url} target="_blank" rel="noreferrer noopener"
                >{inv.name}</a
              >
            {:else}
              {inv.name}
            {/if}
          </span>
          <span class="portfolio__desc">{inv.description}</span>
          <span class="portfolio__via type-tabular">{inv.via}</span>
        </li>
      {/each}
    </ul>
  </section>
</ContentPage>

<style>
  .investing-section {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    column-gap: 0;
    align-items: start;
    scroll-margin-top: calc(var(--header-height) + var(--space-3));
  }

  .investing-section__index {
    grid-column: 1 / -1;
    color: var(--color-text-secondary);
    margin-bottom: var(--space-2);
  }

  .section-bar {
    grid-column: 1 / -1;
    padding-bottom: 14px;
    border-bottom: 1px solid var(--color-border);
  }

  .section-bar__heading {
    margin: 0;
    color: var(--color-text-primary);
  }

  .investing-section__count {
    color: var(--color-text-secondary);
    font-weight: 400;
  }

  .portfolio {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
  }

  .portfolio__row {
    display: grid;
    grid-template-columns: 1fr;
    gap: 4px;
    padding: 16px 0;
    border-bottom: 1px solid var(--color-border);
    scroll-margin-top: calc(var(--header-height) + var(--space-3));
  }

  .portfolio__year,
  .portfolio__via {
    font-family: var(--font-family-sans);
    font-size: var(--font-size-small);
    line-height: 1.4;
    color: var(--color-text-secondary);
  }

  .portfolio__name {
    font-family: var(--font-family-sans);
    font-size: var(--font-size-body);
    line-height: var(--line-height-body);
    font-weight: 500;
    color: var(--color-text-primary);
  }

  .portfolio__desc {
    font-family: var(--font-family-serif);
    font-size: var(--font-size-body);
    line-height: var(--line-height-body);
    color: var(--color-text-secondary);
  }

  @media (min-width: 768px) {
    .investing-section {
      position: relative;
      grid-template-columns: repeat(12, minmax(0, 1fr));
    }

    .investing-section__index {
      position: absolute;
      top: 1px;
      right: calc(100% + 12px);
      grid-column: auto;
      margin-bottom: 0;
      text-align: right;
      white-space: nowrap;
    }

    .section-bar {
      grid-column: 1 / span 9;
      grid-row: 1;
    }

    .portfolio {
      grid-column: 1 / span 9;
      grid-row: 2;
    }

    .portfolio__row {
      grid-template-columns: 6ch minmax(0, 9em) minmax(0, 1fr) auto;
      gap: var(--grid-gutter);
      align-items: baseline;
      padding-right: 12px;
    }

    .portfolio__via {
      text-align: right;
    }
  }

  @media (min-width: 1024px) {
    .investing-section__index {
      right: calc(100% + 16px);
    }
  }
</style>
