<script>
  import BrandMark from './BrandMark.svelte';
  import { NAV, LEGAL_ROWS, SITE_NAME_FULL } from '$lib/site.js';

  const YEAR = 2026;
</script>

<footer class="footer">
  <div class="footer__grid">
    <div class="footer__identity">
      <a href="/" class="footer__brand" aria-label="Richard Liu — home">
        <BrandMark variant="full" label={SITE_NAME_FULL} />
      </a>
      <p class="footer__copyright type-tabular">&copy; {YEAR}</p>
    </div>

    <div class="footer__col footer__col--nav">
      {#each NAV as item (item.href)}
        <a class="footer__link" href={item.href}>{item.label}</a>
      {/each}
    </div>

    <div class="footer__col footer__col--elsewhere">
      {#each LEGAL_ROWS as row, i (i)}
        {#each row as link (link.href)}
          <a
            class="footer__link"
            href={link.href}
            target={link.external ? '_blank' : undefined}
            rel={link.external ? 'noreferrer noopener' : undefined}>{link.label}</a
          >
        {/each}
      {/each}
    </div>
  </div>
</footer>

<style>
  .footer {
    grid-column: 1 / -1;
    grid-row: 2;
    position: relative;
    z-index: 1;
    border-top: 1px solid var(--color-border);
    background: var(--color-background);
    padding: 32px 0 64px;
  }

  .footer__grid {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    column-gap: 0;
    row-gap: 32px;
    align-items: start;
  }

  .footer__identity {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }

  .footer__brand {
    display: inline-flex;
    align-items: center;
    color: var(--color-text-primary);
    text-decoration: none;
  }

  .footer__copyright {
    font-family: var(--font-family-sans);
    font-size: var(--font-size-small);
    line-height: 1.4;
    color: var(--color-text-secondary);
  }

  .footer__col {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }

  .footer__col--nav {
    grid-column: 1 / span 3;
  }

  .footer__col--elsewhere {
    grid-column: 4 / span 3;
  }

  .footer__link {
    font-family: var(--font-family-sans);
    font-size: var(--font-size-footer);
    line-height: 1.4;
    color: var(--color-text-secondary);
    text-decoration: none;
    transition: color 0.15s ease;
  }

  .footer__link:hover,
  .footer__link:focus-visible {
    color: var(--color-text-primary);
  }

  @media (min-width: 768px) {
    .footer {
      padding: 32px 0 96px;
    }

    .footer__grid {
      grid-template-columns: repeat(15, minmax(0, 1fr));
      row-gap: 0;
    }

    .footer__identity {
      grid-column: 1 / span 4;
    }

    .footer__col--nav {
      grid-column: 5 / span 3;
    }

    .footer__col--elsewhere {
      grid-column: 8 / span 3;
    }
  }
</style>
