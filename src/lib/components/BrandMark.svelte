<script>
  import { SITE_NAME } from '$lib/site.js';

  /** @type {{ label?: string }} */
  let { label = SITE_NAME } = $props();
</script>

<span class="brand-mark">
  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" class="seal">
    <rect width="20" height="20" fill="currentColor" />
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

<style>
  .brand-mark {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .wordmark {
    font-size: var(--brand-font-size);
    font-weight: 500;
    line-height: 1;
    letter-spacing: -0.02em;
    white-space: nowrap;
  }

  .seal {
    flex-shrink: 0;
  }

  .seal__glyph {
    fill: var(--color-background);
    font-weight: 500;
  }
</style>
