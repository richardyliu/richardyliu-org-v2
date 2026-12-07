<script>
  import ContentPage from '$lib/components/ContentPage.svelte';
  import LandingScenes from '$lib/components/landing/LandingScenes.svelte';
  import { getPage, getPageSections } from '$lib/content.js';
  import { LANDING_ENABLED, SITE_NAME } from '$lib/site.js';

  /**
   * The homepage is the About prose. The five-scene landing drawing it replaced
   * is still here, behind `LANDING_ENABLED` in $lib/site.js — flip that flag and
   * the drawing comes back, along with the layout's full-viewport treatment.
   *
   * When `!LANDING_ENABLED`, `<ContentPage>` renders `SITE_NAME` (`Richard Liu`)
   * in inner cols 2–9, followed by the inline section jump strip and `about.md`
   * (`#now` `01`, `#probing` `02`).
   */
  const About = getPage('about');
  const SECTIONS = getPageSections('about');
</script>

{#if LANDING_ENABLED}
  <LandingScenes />
{:else}
  <ContentPage title={SITE_NAME} sections={SECTIONS}>
    <About />
  </ContentPage>
{/if}
