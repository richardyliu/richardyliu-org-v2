<script>
  import ContentPage from '$lib/components/ContentPage.svelte';
  import { isoDotDate } from '$lib/content.js';
  import { reveal } from '$lib/actions/reveal.js';

  /** @type {{ data: { posts: import('$lib/content.js').ResearchPost[] } }} */
  let { data } = $props();

  const SECTIONS = [{ id: 'posts', label: 'Posts' }];
</script>

<ContentPage title="Research" sections={SECTIONS}>
  <section class="research-section" id="posts">
    <span class="research-section__index type-index" aria-hidden="true">01</span>

    <ol class="research-list">
      {#each data.posts as post, i (post.slug)}
        <li
          class="research-item"
          data-reveal=""
          use:reveal={{ delay: i * 50 }}
        >
          <a class="research-row" href={`/research/${post.slug}`}>
            <time class="research-row__date type-tabular" datetime={post.date}>
              {isoDotDate(post.date)}
            </time>
            <div class="research-row__body">
              <h2 class="research-row__title">{post.title}</h2>
              {#if post.summary}
                <p class="research-row__summary">{post.summary}</p>
              {/if}
            </div>
          </a>
        </li>
      {/each}
    </ol>
  </section>
</ContentPage>

<style>
  .research-section {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    column-gap: 0;
    align-items: start;
    scroll-margin-top: calc(var(--header-height) + var(--space-3));
  }

  .research-section__index {
    grid-column: 1 / -1;
    color: var(--color-text-secondary);
    margin-bottom: var(--space-2);
  }

  .research-list {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--color-border);
  }

  .research-item {
    border-bottom: 1px solid var(--color-border);
  }

  .research-row {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
    padding: 24px 0;
    color: inherit;
    text-decoration: none;
  }

  .research-row__date {
    font-family: var(--font-family-sans);
    font-size: var(--font-size-small);
    line-height: 1.5;
    color: var(--color-text-secondary);
    white-space: nowrap;
  }

  .research-row__body {
    min-width: 0;
  }

  .research-row__title {
    margin: 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-h2);
    line-height: var(--line-height-heading);
    letter-spacing: var(--tracking-heading);
    font-weight: 500;
    color: var(--color-text-primary);
    text-wrap: balance;
    transition: color 0.15s ease;
  }

  .research-row:hover .research-row__title,
  .research-row:focus-visible .research-row__title {
    color: var(--color-accent);
  }

  .research-row__summary {
    margin: 10px 0 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-body);
    line-height: var(--line-height-body);
    color: var(--color-text-primary);
  }

  @media (min-width: 768px) {
    .research-section {
      position: relative;
      grid-template-columns: repeat(12, minmax(0, 1fr));
    }

    .research-section__index {
      position: absolute;
      top: 34px;
      right: calc(100% + 12px);
      grid-column: auto;
      margin-bottom: 0;
      text-align: right;
      white-space: nowrap;
    }

    .research-list {
      grid-column: 1 / span 9;
      grid-row: 1;
    }

    .research-row {
      grid-template-columns: 12ch minmax(0, 1fr);
      gap: var(--grid-gutter);
      align-items: baseline;
      padding: 32px 0;
    }

    .research-row__date {
      padding-top: 2px;
    }
  }

  @media (min-width: 1024px) {
    .research-section__index {
      right: calc(100% + 16px);
    }
  }
</style>
