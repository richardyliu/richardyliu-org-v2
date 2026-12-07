<script>
  import { monoDate } from '$lib/content.js';
  import { reveal } from '$lib/actions/reveal.js';

  /**
   * Cognition Blog Post pattern inside `.site-main` (inner 6-col mobile /
   * 12-col desktop grid, keeping the global left sticky sidebar intact).
   *
   * @type {{ data: any }}
   */
  let { data } = $props();

  const Notes = $derived(data.component);
</script>

<main class="book">
  <div class="book__nav">
    <a class="book__back link type-small type-tabular" href="/reading">[←] Reading</a>
  </div>

  <article class="book__article">
    <header class="book__header">
      <h1 class="book__title type-article-title">{data.book.title}</h1>
      <div class="book__meta">
        <span class="book__author">{data.book.author}</span>
        <span class="book__date type-tabular">{monoDate(data.book.date)}</span>
      </div>
    </header>

    {#if data.book.coverImage}
      <div class="book__cover">
        <img src={data.book.coverImage} alt={data.book.title} decoding="async" />
      </div>
    {/if}

    {#if Notes}
      <div class="book__prose prose" data-reveal="" use:reveal>
        <Notes />
      </div>
    {/if}
  </article>
</main>

<style>
  .book {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    column-gap: 0;
    align-content: start;
    min-width: 0;
  }

  .book__nav {
    grid-column: 1 / -1;
    margin-bottom: var(--space-3);
  }

  .book__back {
    color: var(--color-text-secondary);
  }

  .book__article {
    grid-column: 1 / -1;
    min-width: 0;
  }

  .book__header {
    padding-bottom: 24px;
    border-bottom: 1px solid var(--color-border);
  }

  .book__title {
    margin: 0;
    text-wrap: balance;
  }

  .book__meta {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 16px;
    margin-top: 16px;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-small);
    line-height: 1.4;
    color: var(--color-text-secondary);
  }

  .book__cover {
    margin-top: 32px;
    max-width: 180px;
    background: var(--color-surface-subtle);
    border: 1px solid var(--color-border);
  }

  .book__cover img {
    display: block;
    width: 100%;
    height: auto;
  }

  .book__prose {
    margin-top: 32px;
    min-width: 0;
  }

  @media (min-width: 768px) {
    .book {
      grid-template-columns: repeat(12, minmax(0, 1fr));
    }

    .book__nav {
      grid-column: 1 / span 9;
      grid-row: 1;
      margin-bottom: var(--space-3);
    }

    .book__article {
      grid-column: 1 / span 9;
      grid-row: 2;
      padding-right: var(--space-3);
    }

    .book__cover {
      max-width: 220px;
    }
  }
</style>
