<script>
  import { ui } from '$lib/state/ui.svelte.js';

  /**
   * Find trigger button with three Cognition-aligned placements:
   * - `sidebar`: sharp 0px outlined button (`Find [F]`, height 28px)
   * - `mobile`: clean 15px plain text button in the mobile top bar
   * - `menu`: full-width 24px row inside the mobile menu overlay
   *
   * @type {{ variant?: 'sidebar' | 'mobile' | 'menu' }}
   */
  let { variant = 'sidebar' } = $props();
</script>

{#if variant === 'sidebar'}
  <button
    class="btn btn--low btn--sm find-trigger find-trigger--sidebar js-only"
    type="button"
    aria-label="Find"
    onclick={() => ui.openFind()}
  >
    <span>Find</span>
    <span class="find-trigger__key">[F]</span>
  </button>
{:else if variant === 'mobile'}
  <button
    class="find-trigger find-trigger--mobile js-only"
    type="button"
    aria-label="Find"
    onclick={() => ui.openFind()}
  >
    Find
  </button>
{:else}
  <button
    class="find-trigger find-trigger--menu type-nav-mobile js-only"
    type="button"
    aria-label="Find"
    onclick={() => ui.openFind()}
  >
    <span>Find</span>
    <span class="find-trigger__menu-key" aria-hidden="true">[F]</span>
  </button>
{/if}

<style>
  .find-trigger--sidebar {
    gap: 6px;
    font-size: var(--font-size-button);
    line-height: 1;
  }

  .find-trigger__key {
    font-variant-numeric: tabular-nums lining-nums;
    font-feature-settings: 'lnum', 'tnum';
    opacity: 0.72;
  }

  .find-trigger--sidebar:hover .find-trigger__key,
  .find-trigger--sidebar:focus-visible .find-trigger__key {
    opacity: 1;
  }

  .find-trigger--mobile {
    appearance: none;
    border: 0;
    background: transparent;
    padding: 0;
    margin: 0;
    font-family: var(--font-family-sans);
    font-size: var(--font-size-nav);
    font-weight: 400;
    line-height: var(--line-height-nav);
    color: var(--color-text-primary);
    cursor: pointer;
    transition: color 0.15s ease;
  }

  .find-trigger--mobile:hover,
  .find-trigger--mobile:focus-visible {
    color: var(--color-accent);
  }

  .find-trigger--menu {
    appearance: none;
    width: 100%;
    border: 0;
    border-bottom: 1px solid var(--color-border);
    border-radius: 0;
    background: transparent;
    padding: 12px 0;
    margin: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    text-align: left;
    color: var(--color-text-primary);
    cursor: pointer;
    transition: color 0.15s ease;
  }

  .find-trigger--menu:hover,
  .find-trigger--menu:focus-visible {
    color: var(--color-accent);
  }

  .find-trigger__menu-key {
    font-size: var(--font-size-small);
    line-height: 1;
    color: var(--color-text-secondary);
    font-variant-numeric: tabular-nums lining-nums;
    font-feature-settings: 'lnum', 'tnum';
  }
</style>
