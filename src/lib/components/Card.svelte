<script>
  import { reveal } from '$lib/actions/reveal.js';

  /**
   * Cognition-styled architectural card: sharp 0px corners, `#e5e3e0` media well
   * with `1px solid var(--color-border)` hairline border, `object-fit: contain`
   * artwork, and metadata below.
   *
   * Supports two metadata layouts:
   *   - `index` (e.g. `01`..`09` on `/building`): Cognition Team pattern — title
   *     left + muted tabular index right on the first row, caption (`sub`) below.
   *   - `meta` (e.g. `11.27.2026` on `/reading`): muted tabular date, title,
   *     and author (`sub`) below.
   *
   * @type {{
   *   href?: string | null,
   *   title: string,
   *   meta?: string,
   *   index?: string,
   *   sub?: string,
   *   src?: string | null,
   *   alt?: string,
   *   ratio?: string,
   *   fit?: 'cover' | 'contain',
   *   external?: boolean,
   *   eager?: boolean,
   *   compact?: boolean,
   *   delay?: number
   * }}
   */
  let {
    href = null,
    title,
    meta = '',
    index = '',
    sub = '',
    src = null,
    alt = '',
    ratio = '1 / 1',
    fit = 'contain',
    external = false,
    eager = false,
    compact = false,
    delay = 0
  } = $props();
</script>

<svelte:element
  this={href ? 'a' : 'div'}
  class="card"
  href={href || undefined}
  target={href && external ? '_blank' : undefined}
  rel={href && external ? 'noreferrer noopener' : undefined}
  data-reveal=""
  use:reveal={{ delay }}
>
  <div class="card__media" style:aspect-ratio={ratio}>
    {#if src}
      <img
        class="card__image"
        style:object-fit={fit}
        {src}
        {alt}
        loading={eager ? 'eager' : 'lazy'}
        decoding="async"
      />
    {/if}
  </div>

  {#if index}
    <div class="card__header">
      <p class="card__title card__title--indexed">{title}</p>
      <span class="card__index type-tabular">{index}</span>
    </div>
  {:else}
    {#if meta}
      <p class="card__meta type-tabular">{meta}</p>
    {/if}
    <p class="card__title">{title}</p>
  {/if}

  {#if sub}
    <p class="card__sub" class:card__sub--compact={compact}>{sub}</p>
  {/if}
</svelte:element>

<style>
  .card {
    display: block;
    color: inherit;
    text-decoration: none;
    min-width: 0;
  }

  .card__media {
    position: relative;
    width: 100%;
    background: var(--color-surface-subtle);
    border: 1px solid var(--color-border);
    border-radius: 0;
    overflow: hidden;
  }

  .card__image {
    width: 100%;
    height: 100%;
  }

  .card__media::after {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--color-text-primary);
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.15s ease;
  }

  a.card:hover .card__media::after,
  a.card:focus-visible .card__media::after {
    opacity: 0.04;
  }

  .card__header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    margin: 10px 0 0;
  }

  .card__index {
    flex-shrink: 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-small);
    line-height: 1.4;
    color: var(--color-text-secondary);
  }

  .card__meta {
    margin: 10px 0 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-small);
    line-height: 1.4;
    color: var(--color-text-secondary);
  }

  .card__title {
    margin: 4px 0 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-body);
    line-height: 1.35;
    font-weight: 500;
    color: var(--color-text-primary);
  }

  .card__title--indexed {
    margin: 0;
    min-width: 0;
  }

  .card__meta + .card__title {
    margin-top: 2px;
  }

  .card__media + .card__title {
    margin-top: 10px;
  }

  a.card:hover .card__title,
  a.card:focus-visible .card__title {
    color: var(--color-accent);
    text-decoration: underline;
    text-decoration-style: dotted;
    text-decoration-color: var(--color-accent-underline);
    text-underline-offset: 4px;
    text-decoration-thickness: 1px;
  }

  .card__sub {
    margin: 4px 0 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-small);
    line-height: 1.4;
    color: var(--color-text-secondary);
  }

  .card__sub--compact {
    font-size: var(--font-size-small);
  }

  .card:focus-visible {
    outline: none;
  }

  .card:focus-visible .card__media {
    outline: 2px solid var(--color-accent);
    outline-offset: 2px;
  }
</style>
