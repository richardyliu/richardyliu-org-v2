<script>
  /**
   * Cognition-styled sharp 0px List / Grid toggle buttons (`btn--sm`).
   *
   * @type {{ value: 'list' | 'grid', onchange: (v: 'list' | 'grid') => void }}
   */
  let { value, onchange } = $props();
</script>

<div class="toggle" role="group" aria-label="View mode">
  <button
    class="btn btn--sm toggle__btn"
    class:btn--high={value === 'list'}
    class:btn--medium={value !== 'list'}
    type="button"
    aria-pressed={value === 'list'}
    onclick={() => onchange('list')}>List</button
  ><button
    class="btn btn--sm toggle__btn"
    class:btn--high={value === 'grid'}
    class:btn--medium={value !== 'grid'}
    type="button"
    aria-pressed={value === 'grid'}
    onclick={() => onchange('grid')}>Grid</button
  >
</div>

<style>
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .toggle__btn {
    border-radius: 0;
  }
</style>
