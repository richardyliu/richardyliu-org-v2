<script>
  /**
   * Landing caption + scene selector.
   *
   * Preserved behind `LANDING_ENABLED` in `$lib/site.js`, unified onto
   * `var(--font-family-sans)` (`KP Duo Sans`) with tabular numerals.
   *
   * @type {{
   *   title: string,
   *   body?: string,
   *   count: number,
   *   active: number,
   *   onselect: (i: number) => void
   * }}
   */
  let { title, body = '', count, active, onselect } = $props();
</script>

<div class="visual-text">
  <div class="visual-description">
    <p class="type-index visual-desc">
      <span class="visual-heading visual-heading--title">{title}</span>
      {#if body}<span class="visual-desc-body">{body}</span>{/if}
    </p>
  </div>

  <nav class="visual-bullets type-small type-tabular" aria-label="Visual selector">
    {#each Array(count) as _, i (i)}
      <button
        class="bullet"
        class:active={i === active}
        type="button"
        aria-current={i === active}
        aria-label={`Visual ${i + 1}`}
        onclick={() => onselect(i)}
      >
        <span class="bracket" aria-hidden="true">[</span><span class="number">{i + 1}</span
        ><span class="bracket" aria-hidden="true">]</span>
      </button>
    {/each}
  </nav>
</div>

<style>
  .visual-text {
    position: absolute;
    bottom: var(--grid-margin);
    left: var(--grid-margin);
    right: var(--grid-margin);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-5);
    pointer-events: auto;
    text-align: center;
    font-family: var(--font-family-sans);
    color: var(--color-text-primary);
    z-index: 2;
  }

  .visual-description {
    display: none;
  }

  .visual-desc {
    margin: 0;
    max-width: 307px;
    opacity: 0;
  }

  .visual-heading {
    display: block;
    font-variant-numeric: tabular-nums lining-nums;
    font-feature-settings: 'lnum', 'tnum';
  }

  .visual-heading--title {
    white-space: pre-line;
  }

  .visual-desc-body {
    display: block;
    margin-top: 1lh;
  }

  .visual-bullets {
    display: flex;
    gap: 12px;
    align-items: center;
    color: var(--color-text-primary);
  }

  .bullet {
    background: none;
    border: none;
    padding: 0;
    margin: 0;
    cursor: pointer;
    color: inherit;
    font: inherit;
    font-feature-settings: inherit;
    letter-spacing: inherit;
    white-space: nowrap;
    line-height: inherit;
  }

  .bullet.active .number {
    visibility: hidden;
  }

  @media (min-width: 1024px) {
    .visual-text {
      left: max(var(--grid-margin), (100vw - var(--layout-max-width)) / 2 + var(--grid-margin));
      right: auto;
      align-items: flex-start;
      text-align: left;
      gap: var(--space-4);
      width: 350px;
    }

    .visual-description {
      display: flex;
      flex-direction: column;
      gap: 16px;
    }

    .visual-desc {
      max-width: 350px;
    }
  }

  @media (hover: hover) and (pointer: fine) {
    .visual-text:hover .visual-desc {
      opacity: 1;
    }
  }
</style>
