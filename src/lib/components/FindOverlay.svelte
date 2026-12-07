<script>
  import { goto } from '$app/navigation';
  import { ui } from '$lib/state/ui.svelte.js';
  import { FIND_PROMPT } from '$lib/site.js';
  import { loadIndex, search, middleTruncate } from '$lib/find.js';

  /**
   * Find overlay. A shell-style quick jump prefixed with `richardyliu/`,
   * styled in Cognition's sharp 0px-radius `#e5e3e0` surface over a
   * translucent warm-stone blurred backdrop (`#e5e3e0` at 72%).
   */

  let query = $state('');
  let selected = $state(0);
  let entries = $state(/** @type {import('$lib/find.js').Entry[]} */ ([]));
  let showShortcuts = $state(false);
  let inputEl = /** @type {HTMLInputElement | undefined} */ ($state());

  let results = $derived(search(entries, query));

  $effect(() => {
    if (ui.findOpen && entries.length === 0) loadIndex().then((e) => (entries = e));
  });

  $effect(() => {
    if (ui.findOpen) {
      inputEl?.focus();
    } else {
      query = '';
      selected = 0;
      showShortcuts = false;
    }
  });

  $effect(() => {
    if (selected >= results.length) selected = Math.max(0, results.length - 1);
  });

  function visit(/** @type {number} */ i) {
    const hit = results[i];
    if (!hit) return;
    ui.closeFind();
    goto(hit.path);
  }

  function onKeydown(/** @type {KeyboardEvent} */ e) {
    if (!ui.findOpen) return;
    if (e.key === 'Escape') {
      if (showShortcuts) showShortcuts = false;
      else ui.closeFind();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length) selected = (selected + 1) % results.length;
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length) selected = (selected - 1 + results.length) % results.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      visit(selected);
    } else if (e.key === '?' && query === '') {
      e.preventDefault();
      showShortcuts = !showShortcuts;
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

{#if ui.findOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <div
    class="overlay"
    role="presentation"
    onclick={() => ui.closeFind()}
  >
    <div class="overlay__anchor">
      <div
        class="overlay__card"
        class:overlay__card--has-results={results.length > 0}
        role="dialog"
        aria-modal="true"
        aria-label="Find"
        tabindex="-1"
        onclick={(e) => e.stopPropagation()}
        onkeydown={() => {}}
      >
        <div class="overlay__input-row">
          <div class="overlay__input field">
            <span class="field__prefix" aria-hidden="true">{FIND_PROMPT}/</span>
            <!-- svelte-ignore a11y_autofocus -->
            <input
              bind:this={inputEl}
              bind:value={query}
              class="field__input"
              type="text"
              autocomplete="off"
              autocorrect="off"
              spellcheck="false"
              aria-label="Find on this site"
              autofocus
            />
          </div>
          <button
            class="overlay__x"
            type="button"
            aria-label="Close find"
            onclick={() => ui.closeFind()}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
              <path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1" />
            </svg>
          </button>
        </div>

        {#if results.length}
          <ul class="overlay__list" role="listbox" aria-label="Search results">
            {#each results as hit, i (`${hit.path}\u0000${hit.title}`)}
              <!-- svelte-ignore a11y_click_events_have_key_events -->
              <li
                class="overlay__item"
                class:overlay__item--selected={i === selected}
                role="option"
                aria-selected={i === selected}
                tabindex="-1"
                onmouseenter={() => (selected = i)}
                onclick={() => visit(i)}
              >
                <span class="overlay__item-title">{hit.title}</span>
                <span class="overlay__item-path type-tabular">{middleTruncate(hit.path)}</span>
              </li>
            {/each}
          </ul>
        {/if}

        <div class="overlay__footer">
          <span class="overlay__footer-left">
            <span class="overlay__footer-group type-tabular">[↓] [↑]</span>
            <button
              class="overlay__footer-group overlay__footer-btn type-tabular"
              type="button"
              onclick={() => (showShortcuts = !showShortcuts)}>[?] Shortcuts</button
            >
          </span>
          <span class="overlay__footer-group type-tabular">[enter] to visit</span>
        </div>
      </div>
    </div>

    <button
      class="btn btn--low overlay__close-btn"
      type="button"
      onclick={() => ui.closeFind()}>Close [esc]</button
    >
  </div>

  {#if showShortcuts}
    <div class="shortcuts" role="dialog" aria-label="Keyboard shortcuts">
      <div class="shortcuts__stage">
        <div class="shortcuts__group">
          <p class="shortcuts__label">Anywhere</p>
          <p class="shortcuts__row"><span class="shortcuts__key type-tabular">[F]</span>Find</p>
          <p class="shortcuts__row"><span class="shortcuts__key type-tabular">[⌘K]</span>Find</p>
          <p class="shortcuts__row"><span class="shortcuts__key type-tabular">[esc]</span>Close</p>
        </div>
        <div class="shortcuts__group">
          <p class="shortcuts__label">In Find</p>
          <p class="shortcuts__row"><span class="shortcuts__key type-tabular">[↓][↑]</span>Move</p>
          <p class="shortcuts__row"><span class="shortcuts__key type-tabular">[enter]</span>Visit</p>
          <p class="shortcuts__row"><span class="shortcuts__key type-tabular">[?]</span>This list</p>
        </div>
        <div class="shortcuts__group">
          <p class="shortcuts__label">On a page</p>
          <p class="shortcuts__row"
            ><span class="shortcuts__key type-tabular">[1-9]</span>Jump to section</p
          >
        </div>
      </div>
      <button
        class="btn btn--low shortcuts__close"
        type="button"
        onclick={() => (showShortcuts = false)}>Close [esc]</button
      >
    </div>
  {/if}
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: calc(var(--z-index-modal) + 30);
    background: var(--color-surface-overlay);
    backdrop-filter: blur(var(--blur-min));
    -webkit-backdrop-filter: blur(var(--blur-min));
    display: flex;
    flex-direction: column;
    align-items: center;
    font-family: var(--font-family-sans);
  }

  .overlay__anchor {
    width: 100%;
    min-width: 0;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    padding: 0;
  }

  .overlay__card {
    background: var(--color-surface);
    border-bottom: 1px solid var(--color-border-strong);
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;
    padding: 0;
    border-radius: 0;
  }

  .overlay__card--has-results {
    padding-bottom: 12px;
  }

  .overlay__input-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    min-height: 56px;
    box-sizing: border-box;
    font-size: var(--font-size-body);
    line-height: var(--line-height-body);
  }

  .overlay__input {
    flex: 1 1 0;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0;
  }

  .field__prefix {
    white-space: pre;
    pointer-events: none;
    color: var(--color-text-secondary);
    font-size: 16px;
  }

  .field__input {
    flex: 1 1 0;
    min-width: 0;
    border: 0;
    outline: 0;
    background: transparent;
    color: var(--color-text-primary);
    caret-color: var(--color-text-primary);
    caret-shape: block;
    padding: 0;
    margin: 0;
    appearance: none;
    font-family: var(--font-family-sans);
    font-size: 16px;
    line-height: var(--line-height-body);
  }

  .field__input::selection {
    background: var(--color-text-primary);
    color: var(--color-surface);
  }

  .overlay__x {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 32px;
    height: 32px;
    padding: 0;
    border: none;
    border-radius: 0;
    background: transparent;
    color: var(--color-text-secondary);
    cursor: pointer;
    transition: color 0.15s ease;
  }

  .overlay__x:hover {
    color: var(--color-text-primary);
  }

  .overlay__list {
    list-style: none;
    margin: 0;
    padding: 4px 8px 0;
    border-top: 1px solid var(--color-border);
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .overlay__item {
    display: flex;
    align-items: center;
    gap: 16px;
    height: 34px;
    padding: 0 8px;
    box-sizing: border-box;
    cursor: pointer;
    min-width: 0;
    overflow: hidden;
    font-size: var(--font-size-small);
    line-height: 1.4;
  }

  .overlay__item--selected {
    background: rgba(23, 25, 32, 0.06);
  }

  .overlay__item-title {
    flex: 1 1 0;
    min-width: 0;
    color: var(--color-text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .overlay__item-path {
    flex: 0 1 auto;
    max-width: 60%;
    min-width: 0;
    margin-left: auto;
    color: var(--color-text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: right;
  }

  .overlay__footer {
    display: none;
    justify-content: space-between;
    align-items: center;
    margin-top: 24px;
    padding: 12px 16px;
    border-top: 1px solid var(--color-border);
    color: var(--color-text-secondary);
    font-size: var(--font-size-small);
    line-height: 1.4;
  }

  .overlay__footer-left {
    display: inline-flex;
    align-items: center;
    gap: var(--space-3);
  }

  .overlay__footer-group {
    display: inline-flex;
    align-items: center;
    color: var(--color-text-secondary);
  }

  .overlay__footer-btn {
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    letter-spacing: inherit;
    cursor: pointer;
  }

  .overlay__footer-btn:hover {
    color: var(--color-text-primary);
  }

  .overlay__close-btn {
    display: none;
    position: fixed;
    bottom: var(--container-padding);
    left: 50%;
    transform: translateX(-50%);
    background: var(--color-surface);
  }

  @media (min-width: 768px) {
    .field__prefix,
    .field__input {
      font-size: var(--font-size-body);
    }

    .overlay__anchor {
      max-width: var(--layout-max-width);
      padding-inline: var(--container-padding);
      align-items: center;
      margin-top: 28vh;
    }

    .overlay__card {
      width: 624px;
      max-width: 100%;
      border: 1px solid var(--color-border-strong);
    }

    .overlay__card--has-results {
      padding-bottom: 0;
    }

    .overlay__footer {
      display: flex;
    }

    .overlay__close-btn {
      display: inline-flex;
    }
  }

  /* ------------------------------------------------------------- shortcuts */
  .shortcuts {
    position: fixed;
    inset: 0;
    z-index: calc(var(--z-index-modal) + 40);
    background: var(--color-background);
    color: var(--color-text-primary);
    font-family: var(--font-family-sans);
    font-size: var(--font-size-small);
    line-height: 1.5;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .shortcuts__stage {
    position: relative;
    min-height: 100%;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
    padding: calc(var(--header-height) + var(--space-6)) var(--container-padding)
      calc(var(--btn-height) + var(--container-padding) + var(--space-4));
  }

  .shortcuts__label {
    margin: 0 0 6px;
    color: var(--color-text-secondary);
    font-weight: 500;
  }

  .shortcuts__row {
    margin: 0;
  }

  .shortcuts__key {
    display: inline-block;
    width: calc(var(--nav-marker-width) * 2);
    color: var(--color-text-secondary);
  }

  .shortcuts__close {
    position: fixed;
    bottom: var(--container-padding);
    left: 50%;
    transform: translateX(-50%);
    background: var(--color-background);
  }

  @media (min-width: 768px) {
    .shortcuts__stage {
      max-width: var(--layout-max-width);
      margin-inline: auto;
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      align-content: center;
      gap: var(--grid-gutter);
      padding-block: calc(var(--header-height) + var(--space-6));
    }
  }
</style>
