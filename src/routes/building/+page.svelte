<script>
  import ContentPage from '$lib/components/ContentPage.svelte';
  import RichTextModule from '$lib/components/RichTextModule.svelte';
  import Card from '$lib/components/Card.svelte';

  /**
   * /building — explicit `Building` header, overview prose in inner cols 2–9,
   * and 9 build cards in a 3-column grid spanning inner cols 2–12 (`outer cols 5–15`),
   * matching Cognition's Team layout.
   *
   * @type {{ data: { builds: { slug: string, title: string, caption: string, image: string, alt: string, url: string }[] } }}
   */
  let { data } = $props();

  const SECTIONS = [
    { id: 'overview', label: 'Overview' },
    { id: 'builds', label: 'Builds' }
  ];
</script>

<ContentPage title="Building" sections={SECTIONS}>
  <RichTextModule id="overview" index="01">
    <p>
      I've been playing with LEGO for as long as I can remember. In elementary school I
      was introduced to early 3D printers: I'd lay masking tape on the print bed, check
      the model files for assembly by hand, and slice them myself. I learned Logo and
      Scratch at 8, started competitive programming in Pascal at 9, and switched to C++
      at 11. In middle school I taught myself full-stack web development, and during the
      COVID lockdown I built my first website in PHP and JavaScript on a rented cloud
      server. I joined
      <a href="https://www.thebluealliance.com/team/6353" target="_blank" rel="noreferrer noopener"
        >FRC Team 6353</a
      > and led engineering all three years of high school, then went to college to
      immerse myself in startup culture.
    </p>
  </RichTextModule>

  <section class="builds-section" id="builds">
    <span class="builds-section__index type-index" aria-hidden="true">02</span>

    <h2 class="builds-section__heading">
      Builds <span class="builds-section__count type-tabular">[{data.builds.length}]</span>
    </h2>

    <ol class="builds">
      {#each data.builds as build, i (build.slug)}
        <li class="build" id={build.slug}>
          <Card
            href={build.url || null}
            external={Boolean(build.url)}
            index={String(i + 1).padStart(2, '0')}
            title={build.title}
            sub={build.caption}
            src={build.image}
            alt={build.alt}
            ratio="4 / 3"
            eager={i < 3}
            delay={(i % 3) * 60}
          />
        </li>
      {/each}
    </ol>
  </section>
</ContentPage>

<style>
  .builds-section {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    column-gap: 0;
    align-items: start;
    scroll-margin-top: calc(var(--header-height) + var(--space-3));
  }

  .builds-section__index {
    grid-column: 1 / -1;
    color: var(--color-text-secondary);
    margin-bottom: var(--space-2);
  }

  .builds-section__heading {
    grid-column: 1 / -1;
    margin: 0 0 var(--space-4);
    color: var(--color-text-primary);
  }

  .builds-section__count {
    color: var(--color-text-secondary);
    font-weight: 400;
  }

  .builds {
    grid-column: 1 / -1;
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: 1fr;
    gap: var(--space-5) var(--grid-gutter);
  }

  .build {
    min-width: 0;
    scroll-margin-top: calc(var(--header-height) + var(--space-3));
  }

  @media (min-width: 768px) {
    .builds-section {
      position: relative;
      grid-template-columns: repeat(12, minmax(0, 1fr));
    }

    .builds-section__index {
      position: absolute;
      top: 1px;
      right: calc(100% + 12px);
      grid-column: auto;
      margin-bottom: 0;
      text-align: right;
      white-space: nowrap;
    }

    .builds-section__heading {
      grid-column: 1 / span 9;
      grid-row: 1;
    }

    .builds {
      grid-column: 1 / -1;
      grid-row: 2;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @media (min-width: 1024px) {
    .builds-section__index {
      right: calc(100% + 16px);
    }

    .builds {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
  }
</style>
