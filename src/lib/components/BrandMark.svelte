<script>
  import { SITE_NAME } from '$lib/site.js';

  /**
   * Site identity mark: sharp 20x20 architectural seal (`劉`) + wordmark in
   * unified KP Duo Sans Medium (`15px`).
   *
   * @type {{ variant?: 'full' | 'word' | 'seal', size?: number, label?: string }}
   */
  let { variant = 'full', size = 20, label = SITE_NAME } = $props();
</script>

{#if variant === 'seal'}
  <svg
    width={size}
    height={size}
    viewBox="0 0 20 20"
    role="img"
    aria-label={label}
    class="seal"
  >
    <rect x="0" y="0" width="20" height="20" rx="0" fill="currentColor" />
    <text
      x="10"
      y="10.25"
      text-anchor="middle"
      dominant-baseline="central"
      font-size="12.5"
      class="seal__glyph">劉</text
    >
  </svg>
{:else if variant === 'word'}
  <span class="wordmark">{label}</span>
{:else}
  <span class="brand-mark">
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      aria-hidden="true"
      class="seal"
    >
      <rect x="0" y="0" width="20" height="20" rx="0" fill="currentColor" />
      <text
        x="10"
        y="10.25"
        text-anchor="middle"
        dominant-baseline="central"
        font-size="12.5"
        class="seal__glyph">劉</text
      >
    </svg>
    <span class="wordmark">{label}</span>
  </span>
{/if}

<style>
  .brand-mark {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: inherit;
    min-width: 0;
  }

  .wordmark {
    font-family: var(--font-family-sans);
    font-size: var(--brand-font-size);
    font-weight: 500;
    line-height: 1;
    letter-spacing: -0.02em;
    white-space: nowrap;
  }

  .seal {
    display: block;
    flex-shrink: 0;
  }

  .seal__glyph {
    fill: var(--color-background);
    font-family: var(--font-family-sans);
    font-weight: 500;
  }
</style>
