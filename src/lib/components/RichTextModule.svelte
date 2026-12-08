<script>
  import { reveal } from '$lib/actions/reveal.js';

  /**
   * @type {{
   *   id?: string,
   *   heading?: string,
   *   index?: string,
   *   children: import('svelte').Snippet
   * }}
   */
  let { id, heading, index = '', children } = $props();
</script>

<section class="rich-text-module" {id}>
  <span
    class="rich-text-module__index type-index"
    class:rich-text-module__index--auto={!index}
    aria-hidden="true"
  >
    {#if index}{index}{/if}
  </span>

  <div class="rich-text-module__body prose" data-reveal="" use:reveal>
    {#if heading}
      <h2 class="rich-text-module__heading">{heading}</h2>
    {/if}
    {@render children()}
  </div>
</section>

<style>
  .rich-text-module {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    align-items: start;
    scroll-margin-top: calc(var(--header-height) + var(--space-3));
  }

  .rich-text-module__index {
    grid-column: 1 / -1;
    color: var(--color-text-secondary);
    margin-bottom: var(--space-2);
  }

  .rich-text-module:nth-child(1) .rich-text-module__index--auto::before { content: '01'; }
  .rich-text-module:nth-child(2) .rich-text-module__index--auto::before { content: '02'; }
  .rich-text-module:nth-child(3) .rich-text-module__index--auto::before { content: '03'; }
  .rich-text-module:nth-child(4) .rich-text-module__index--auto::before { content: '04'; }

  .rich-text-module__body {
    grid-column: 1 / -1;
    min-width: 0;
  }

  .rich-text-module__heading {
    margin: 0 0 var(--space-line-break);
  }

  @media (min-width: 768px) {
    .rich-text-module {
      position: relative;
      grid-template-columns: repeat(12, minmax(0, 1fr));
    }

    .rich-text-module__index {
      position: absolute;
      top: 1px;
      right: calc(100% + 12px);
      grid-column: auto;
      margin-bottom: 0;
      text-align: right;
      white-space: nowrap;
    }

    .rich-text-module__body {
      grid-column: 1 / span 9;
      grid-row: 1;
      padding-right: var(--space-3);
    }
  }

  @media (min-width: 1024px) {
    .rich-text-module__index {
      right: calc(100% + 16px);
    }
  }
</style>
