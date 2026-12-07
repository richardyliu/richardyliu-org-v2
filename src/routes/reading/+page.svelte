<script>
  import ContentPage from '$lib/components/ContentPage.svelte';
  import Card from '$lib/components/Card.svelte';
  import ListGridToggle from '$lib/components/ListGridToggle.svelte';
  import { monoDate } from '$lib/content.js';

  /** @type {{ data: {
        shelf: import('$lib/content.js').ShelfEntry[],
        articles: import('$lib/content.js').Article[]
      } }} */
  let { data } = $props();

  let view = $state(/** @type {'list' | 'grid'} */ ('grid'));

  const slugOf = (/** @type {string} */ s) => s.split('/').filter(Boolean).pop() ?? s;

  let recent = $derived(data.shelf.slice(0, 8));

  const SECTIONS = [
    { id: 'recent', label: 'Recent' },
    { id: 'all-reading', label: 'All Reading' },
    { id: 'articles', label: 'Articles' }
  ];
</script>

<ContentPage title="Reading" sections={SECTIONS}>
  <section class="reading-section" id="recent">
    <span class="reading-section__index type-index" aria-hidden="true">01</span>
    <h2 class="reading-section__heading">Recent</h2>
    <ul class="shelf-grid">
      {#each recent as book, i (book.slug)}
        <li id={slugOf(book.slug)} class="anchor-row">
          <Card
            href={book.hasNotes ? book.slug : null}
            title={book.title}
            sub={book.author}
            meta={monoDate(book.date)}
            src={book.coverImage}
            alt={book.title}
            ratio="2 / 3"
            fit="contain"
            eager={i < 4}
            delay={i * 40}
          />
        </li>
      {/each}
    </ul>
  </section>

  <section class="reading-section" id="all-reading">
    <span class="reading-section__index type-index" aria-hidden="true">02</span>

    <div class="section-bar">
      <h2 class="section-bar__heading">
        All Reading <span class="reading-section__count type-tabular">[{data.shelf.length}]</span>
      </h2>
      <ListGridToggle value={view} onchange={(v) => (view = v)} />
    </div>

    {#if view === 'grid'}
      <ul class="shelf-grid shelf-grid--dense">
        {#each data.shelf as book (book.slug)}
          <li id={slugOf(book.slug)} class="anchor-row">
            <Card
              href={book.hasNotes ? book.slug : null}
              title={book.title}
              sub={book.author}
              meta={monoDate(book.date)}
              src={book.coverImage}
              alt={book.title}
              ratio="2 / 3"
              fit="contain"
              compact
            />
          </li>
        {/each}
      </ul>
    {:else}
      <ul class="shelf-list">
        {#each data.shelf as book (book.slug)}
          <li class="shelf-row anchor-row" id={slugOf(book.slug)}>
            <span class="shelf-row__date type-tabular">{monoDate(book.date)}</span>
            <span class="shelf-row__title">
              {#if book.hasNotes}
                <a class="link" href={book.slug}>{book.title}</a>
              {:else}
                {book.title}
              {/if}
            </span>
            <span class="shelf-row__author">{book.author}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </section>

  <section class="reading-section" id="articles">
    <span class="reading-section__index type-index" aria-hidden="true">03</span>

    <div class="section-bar">
      <h2 class="section-bar__heading">
        Articles <span class="reading-section__count type-tabular">[{data.articles.length}]</span>
      </h2>
    </div>

    <ul class="article-list">
      {#each data.articles as article (article.slug)}
        <li class="article-row anchor-row" id={article.slug}>
          <span class="article-row__date type-tabular">{monoDate(article.date)}</span>
          <span class="article-row__title">{article.title}</span>
        </li>
      {/each}
    </ul>
  </section>
</ContentPage>

<style>
  .reading-section {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    column-gap: 0;
    align-items: start;
    scroll-margin-top: calc(var(--header-height) + var(--space-3));
  }

  .reading-section__index {
    grid-column: 1 / -1;
    color: var(--color-text-secondary);
    margin-bottom: var(--space-2);
  }

  .reading-section__heading {
    grid-column: 1 / -1;
    margin: 0 0 var(--space-4);
    color: var(--color-text-primary);
  }

  .reading-section__count {
    color: var(--color-text-secondary);
    font-weight: 400;
  }

  .section-bar {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--grid-gutter);
    padding-bottom: 14px;
    border-bottom: 1px solid var(--color-border);
    margin-bottom: var(--space-4);
  }

  .section-bar__heading {
    margin: 0;
    color: var(--color-text-primary);
  }

  .shelf-grid {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--space-5) var(--grid-gutter);
  }

  .anchor-row {
    min-width: 0;
    scroll-margin-top: calc(var(--header-height) + var(--space-3));
  }

  .shelf-list,
  .article-list {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
  }

  .shelf-list {
    margin-top: calc(var(--space-4) * -1);
  }

  .article-list {
    margin-top: calc(var(--space-4) * -1);
  }

  .shelf-row,
  .article-row {
    display: grid;
    grid-template-columns: 1fr;
    gap: 2px;
    padding: 14px 0;
    border-bottom: 1px solid var(--color-border);
  }

  .shelf-row__date,
  .article-row__date {
    font-family: var(--font-family-sans);
    font-size: var(--font-size-small);
    line-height: 1.4;
    color: var(--color-text-secondary);
  }

  .shelf-row__title,
  .article-row__title {
    font-family: var(--font-family-sans);
    font-size: var(--font-size-body);
    line-height: var(--line-height-body);
    color: var(--color-text-primary);
    min-width: 0;
  }

  .shelf-row__author {
    font-family: var(--font-family-sans);
    font-size: var(--font-size-small);
    line-height: 1.4;
    color: var(--color-text-secondary);
    min-width: 0;
  }

  @media (min-width: 768px) {
    .reading-section {
      position: relative;
      grid-template-columns: repeat(12, minmax(0, 1fr));
    }

    .reading-section__index {
      position: absolute;
      top: 6px;
      right: calc(100% + 12px);
      grid-column: auto;
      margin-bottom: 0;
      text-align: right;
      white-space: nowrap;
    }

    .reading-section__heading,
    .section-bar {
      grid-column: 1 / span 9;
      grid-row: 1;
    }

    .shelf-grid {
      grid-column: 1 / -1;
      grid-row: 2;
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .shelf-grid--dense {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }

    .shelf-list,
    .article-list {
      grid-column: 1 / span 9;
      grid-row: 2;
    }

    .shelf-row {
      grid-template-columns: 11ch minmax(0, 1fr) minmax(0, 14em);
      gap: var(--grid-gutter);
      align-items: baseline;
      padding-right: 12px;
    }

    .shelf-row__author {
      text-align: right;
    }

    .article-row {
      grid-template-columns: 11ch minmax(0, 1fr);
      gap: var(--grid-gutter);
      align-items: baseline;
      padding-right: 12px;
    }
  }

  @media (min-width: 1024px) {
    .reading-section__index {
      right: calc(100% + 16px);
    }

    .shelf-grid {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }

    .shelf-grid--dense {
      grid-template-columns: repeat(6, minmax(0, 1fr));
    }
  }
</style>
