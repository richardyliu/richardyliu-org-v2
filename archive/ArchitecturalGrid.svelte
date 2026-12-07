<script>
  /**
   * Cognition-style architectural vertical hairlines, fixed viewport top ticks,
   * and bottom fade gradient.
   *
   * Placed in Row 1 of `.content-grid` (`grid-column: 1 / -1; grid-row: 1;`)
   * so it spans the exact height of the page content above `<Footer />`.
   *
   * Mobile (<768px): 6-col grid, renders ONLY the col-1 left hairline (200px
   * top fade) so the 6-col grid never spawns implicit columns or overflow.
   *
   * Desktop (>=768px): 15-col grid, renders 1px vertical hairlines at the left
   * edge of cols 1, 4, 5, 13, 15 (cols 1/4/15 full height, col 5 200px fade,
   * col 13 600px fade), fixed 2×8px viewport top ticks inside #e5e3e0 caps,
   * and a bottom linear fade above the footer border.
   */
</script>

<div class="arch-grid" aria-hidden="true">
  <div class="arch-grid__lines">
    <div class="arch-grid__line arch-grid__line--1"></div>
    <div class="arch-grid__line arch-grid__line--4"></div>
    <div class="arch-grid__line arch-grid__line--5"></div>
    <div class="arch-grid__line arch-grid__line--13"></div>
    <div class="arch-grid__line arch-grid__line--15"></div>
  </div>

  <div class="arch-grid__bottom-fade"></div>
</div>

<div class="arch-ticks" aria-hidden="true">
  <div class="arch-ticks__grid">
    <div class="arch-ticks__cap arch-ticks__cap--1"><span class="arch-ticks__mark"></span></div>
    <div class="arch-ticks__cap arch-ticks__cap--4"><span class="arch-ticks__mark"></span></div>
    <div class="arch-ticks__cap arch-ticks__cap--5"><span class="arch-ticks__mark"></span></div>
    <div class="arch-ticks__cap arch-ticks__cap--13"><span class="arch-ticks__mark"></span></div>
    <div class="arch-ticks__cap arch-ticks__cap--15"><span class="arch-ticks__mark"></span></div>
  </div>
</div>

<style>
  .arch-grid {
    grid-column: 1 / -1;
    grid-row: 1;
    position: relative;
    pointer-events: none;
    z-index: 0;
    align-self: stretch;
  }

  .arch-grid__lines {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    column-gap: 0;
  }

  .arch-grid__line {
    grid-row: 1;
    justify-self: start;
    width: 1px;
  }

  /* Mobile: only col 1 left hairline with subtle 200px top fade */
  .arch-grid__line--1 {
    grid-column: 1;
    height: 200px;
    background: linear-gradient(to bottom, var(--color-border) 0%, transparent 100%);
  }

  .arch-grid__line--4,
  .arch-grid__line--5,
  .arch-grid__line--13,
  .arch-grid__line--15 {
    display: none;
  }

  .arch-grid__bottom-fade {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 200px;
    background: linear-gradient(to bottom, rgba(229, 227, 224, 0) 0%, var(--color-background) 100%);
  }

  /* Fixed viewport top tick marks (desktop only) */
  .arch-ticks {
    display: none;
  }

  @media (min-width: 768px) {
    .arch-grid__lines {
      grid-template-columns: repeat(15, minmax(0, 1fr));
    }

    .arch-grid__line--1 {
      grid-column: 1;
      height: 100%;
      background: var(--color-border);
    }

    .arch-grid__line--4 {
      display: block;
      grid-column: 4;
      height: 100%;
      background: var(--color-border);
    }

    .arch-grid__line--5 {
      display: block;
      grid-column: 5;
      height: 200px;
      background: linear-gradient(to bottom, var(--color-border) 0%, transparent 100%);
    }

    .arch-grid__line--13 {
      display: block;
      grid-column: 13;
      height: 600px;
      background: linear-gradient(to bottom, var(--color-border) 0%, transparent 100%);
    }

    .arch-grid__line--15 {
      display: block;
      grid-column: 15;
      height: 100%;
      background: var(--color-border);
    }

    .arch-grid__bottom-fade {
      height: 400px;
    }

    .arch-ticks {
      display: block;
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      z-index: 35;
      pointer-events: none;
    }

    .arch-ticks__grid {
      max-width: var(--layout-max-width);
      width: 100%;
      box-sizing: border-box;
      margin-inline: auto;
      padding-inline: var(--container-padding);
      display: grid;
      grid-template-columns: repeat(15, minmax(0, 1fr));
      column-gap: 0;
    }

    .arch-ticks__cap {
      grid-row: 1;
      justify-self: start;
      background: var(--color-background);
      padding: 8px 0 4px;
      width: 3px;
      margin-left: -0.5px;
      display: flex;
      justify-content: center;
    }

    .arch-ticks__cap--1 { grid-column: 1; }
    .arch-ticks__cap--4 { grid-column: 4; }
    .arch-ticks__cap--5 { grid-column: 5; }
    .arch-ticks__cap--13 { grid-column: 13; }
    .arch-ticks__cap--15 { grid-column: 15; }

    .arch-ticks__mark {
      display: block;
      width: 2px;
      height: 8px;
      background: var(--color-text-secondary);
      opacity: 0.5;
    }
  }
</style>
