<script>
  import PageSidebar from '$lib/components/PageSidebar.svelte';
  import { researchDate } from '$lib/content.js';
  import { reveal } from '$lib/actions/reveal.js';

  /**
   * Cognition Blog Post pattern inside `.site-main` (aligned to the 2nd
   * vertical architectural line, inner cols 1–9 on desktop).
   *
   * @type {{ data: { post: import('$lib/content.js').ResearchPost, component: import('svelte').Component } }}
   */
  let { data } = $props();

  const Body = $derived(data.component);
</script>

{#if data.post.sections.length}
  <PageSidebar sections={data.post.sections} />
{/if}

<main class="post">
  <div class="post__nav">
    <a class="post__back link type-small type-tabular" href="/research">[←] Research</a>
  </div>

  <article class="post__article">
    <header class="post__header" data-reveal="" use:reveal>
      <h1 class="post__title">{data.post.title}</h1>
      <div class="post__meta">
        <span class="post__author">
          By {data.post.author}
          {#if data.post.repo}
            <span class="post__sep" aria-hidden="true">·</span>
            <a class="link" href={data.post.repo} target="_blank" rel="noreferrer noopener"
              >GitHub</a
            >
          {/if}
        </span>
        <time class="post__date type-tabular" datetime={data.post.date}>
          {researchDate(data.post.date)}
        </time>
      </div>
    </header>

    {#if data.post.summary}
      <p class="post__lead" data-reveal="" use:reveal={{ delay: 60 }}>{data.post.summary}</p>
    {/if}

    <div class="post__prose prose" data-reveal="" use:reveal={{ delay: 110 }}>
      <Body />
    </div>

    <footer class="post__footer" data-reveal="" use:reveal>
      <a class="link type-small type-tabular" href="/research">[←] Back to Research</a>
      {#if data.post.repo}
        <a
          class="link type-small"
          href={data.post.repo}
          target="_blank"
          rel="noreferrer noopener">Source on GitHub ↗</a
        >
      {/if}
    </footer>
  </article>
</main>

<style>
  .post {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    column-gap: 0;
    align-content: start;
    min-width: 0;
  }

  .post__nav {
    grid-column: 1 / -1;
    margin-bottom: var(--space-3);
  }

  .post__back {
    color: var(--color-text-secondary);
  }

  .post__article {
    grid-column: 1 / -1;
    min-width: 0;
  }

  .post__header {
    padding-bottom: 24px;
    border-bottom: 1px solid var(--color-border);
  }

  .post__title {
    margin: 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-h1);
    line-height: 1.15;
    letter-spacing: var(--tracking-display);
    font-weight: 400;
    text-wrap: balance;
  }

  .post__meta {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 16px;
    margin-top: 20px;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-small);
    line-height: 1.4;
    color: var(--color-text-secondary);
  }

  .post__sep {
    margin-inline: 6px;
    opacity: 0.6;
  }

  .post__lead {
    margin: 28px 0 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-body);
    line-height: 1.6;
    font-style: italic;
    color: var(--color-text-secondary);
  }

  .post__prose {
    margin-top: 28px;
    min-width: 0;
  }

  .post__footer {
    margin-top: var(--space-7);
    padding-top: var(--space-4);
    border-top: 1px solid var(--color-border);
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 12px 24px;
    color: var(--color-text-secondary);
  }

  @media (min-width: 768px) {
    .post {
      grid-template-columns: repeat(12, minmax(0, 1fr));
    }

    .post__nav {
      grid-column: 1 / span 9;
      grid-row: 1;
      margin-bottom: var(--space-3);
    }

    .post__article {
      grid-column: 1 / span 9;
      grid-row: 2;
      padding-right: var(--space-3);
    }

    .post__lead {
      margin-top: 32px;
    }

    .post__prose {
      margin-top: 32px;
    }
  }
</style>
