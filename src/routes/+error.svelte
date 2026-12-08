<script>
  import { page } from '$app/state';
</script>

<main class="error">
  <p class="error__code type-index">[{page.status}]</p>
  <div class="error__body">
    <h1 class="error__title">{page.error?.message ?? 'Something went wrong'}</h1>
    <p class="error__actions">
      <a class="btn btn--low type-tabular" href="/">[←] Home</a>
    </p>
  </div>
</main>

<style>
  .error {
    grid-column: 1 / -1;
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    column-gap: 0;
    align-items: start;
    min-width: 0;
  }

  .error__code {
    grid-column: 1 / -1;
    color: var(--color-text-secondary);
    margin-bottom: var(--space-2);
  }

  .error__body {
    grid-column: 1 / -1;
    min-width: 0;
  }

  .error__title {
    margin: 0;
  }

  .error__actions {
    margin-top: var(--space-5);
  }

  @media (min-width: 768px) {
    .error {
      position: relative;
      grid-template-columns: repeat(12, minmax(0, 1fr));
    }

    .error__code {
      position: absolute;
      top: 2px;
      right: calc(100% + 12px);
      grid-column: auto;
      margin-bottom: 0;
      text-align: right;
      white-space: nowrap;
    }

    .error__body {
      grid-column: 1 / span 9;
      grid-row: 1;
    }
  }

  @media (min-width: 1024px) {
    .error__code {
      right: calc(100% + 16px);
    }
  }
</style>
