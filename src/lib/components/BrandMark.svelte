<script>
  import { SITE_NAME } from '$lib/site.js';

  /** @type {{ label?: string }} */
  let { label = SITE_NAME } = $props();
</script>

<span class="brand-mark">{label}</span>

<style>
  .brand-mark {
    display: inline-flex;
    align-items: center;
    min-width: 0;
    font-size: var(--brand-font-size);
    font-weight: 500;
    line-height: 1;
    letter-spacing: -0.02em;
    white-space: nowrap;
  }
</style>
