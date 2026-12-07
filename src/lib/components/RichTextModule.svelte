<script>
  import { reveal } from '$lib/actions/reveal.js';

  /**
   * A block of prose on the Cognition inner architectural grid.
   *
   * Mobile (<768px): 6 columns, marker stacks compactly above the prose.
   * Desktop (>=768px): 12 columns inside `.site-main`:
   *   - `01`, `02`, ... index marker positioned just left of the 2nd vertical line (`--4`)
   *   - Inner cols 1–9 (= outer cols 4–12): optional `h2` heading + `.prose`, left-aligned to `--4`
   *
   * When `index` is omitted (e.g. inside `about.md`), `:nth-child` CSS markers
   * supply `01`, `02`, ... automatically from the section's position in
   * `.content-page__modules`.
   *
   * @type {{
   *   id?: string,
   *   half?: boolean,
   *   heading?: string,
   *   index?: string,
   *   children: import('svelte').Snippet
   * }}
   */
  let { id, half = false, heading, index = '', children } = $props();
</script>

<section class="rich-text-module" class:rich-text-module--half={half} {id}>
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
    column-gap: 0;
    align-items: start;
    scroll-margin-top: calc(var(--header-height) + var(--space-3));
  }

  .rich-text-module__index {
    grid-column: 1 / -1;
    color: var(--color-text-secondary);
    margin-bottom: var(--space-2);
  }

  .rich-text-module:nth-child(1) .rich-text-module__index--auto::before {
    content: '01';
  }

  .rich-text-module:nth-child(2) .rich-text-module__index--auto::before {
    content: '02';
  }

  .rich-text-module:nth-child(3) .rich-text-module__index--auto::before {
    content: '03';
  }

  .rich-text-module:nth-child(4) .rich-text-module__index--auto::before {
    content: '04';
  }

  .rich-text-module__body {
    grid-column: 1 / -1;
    min-width: 0;
  }

  .rich-text-module__heading {
    margin: 0 0 var(--space-line-break);
    color: var(--color-text-primary);
  }

  @media (min-width: 768px) {
    .rich-text-module {
      position: relative;
      grid-template-columns: repeat(12, minmax(0, 1fr));
    }

    .rich-text-module__index {
      position: absolute;
      top: 4px;
      right: calc(100% + 12px);
      grid-column: auto;
      margin-bottom: 0;
      text-align: right;
      white-space: nowrap;
    }

    .rich-text-module__body {
      grid-column: 1 / span 9;
      grid-row: 1;
      box-sizing: border-box;
      max-width: 100%;
      min-width: 0;
      padding-right: var(--space-3);
    }
  }

  @media (min-width: 1024px) {
    .rich-text-module__index {
      right: calc(100% + 16px);
    }
  }
</style>
