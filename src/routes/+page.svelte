<script>
  import ContentPage from '$lib/components/ContentPage.svelte';
  import { getPage, getPageSections } from '$lib/content.js';
  import { SITE_NAME } from '$lib/site.js';

  const About = getPage('about');
  const SECTIONS = getPageSections('about');
</script>

<ContentPage title={SITE_NAME} sections={SECTIONS}>
  <About />
</ContentPage>
