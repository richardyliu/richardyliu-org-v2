<script>
  import ContentPage from '$lib/components/ContentPage.svelte';
  import RichTextModule from '$lib/components/RichTextModule.svelte';

  const SECTIONS = [
    { id: 'type', label: 'Type' },
    { id: 'system', label: 'System' }
  ];
</script>

<ContentPage title="Colophon" sections={SECTIONS}>
  <RichTextModule id="type" index="01" heading="Type">
    <p>
      Titles, headings, and UI controls are set in KP Duo Sans, paired with Martina Plantijn
      for body prose and Geist Mono for code, on a warm-stone <code>#e5e3e0</code> canvas
      with <code>#171920</code> ink and <code>#1a6193</code> accents.
    </p>
    <p>
      Han characters fall through cleanly to system CJK sans and serif — PingFang SC /
      Hiragino Sans GB for headings and Songti SC / Noto Serif CJK SC for prose — while
      numerals for dates, counts, and section markers use tabular lining figures.
    </p>
  </RichTextModule>

  <RichTextModule id="system" index="02" heading="System">
    <p>
      SvelteKit, prerendered to static files. No CSS framework: the visual system is built
      with custom properties resolving at a single 768px breakpoint, on a 6/15-column
      architectural grid capped at 1440px.
    </p>
    <p>
      Find is a build-time JSON index over the content sources, scored on the client. It is
      not fuzzy — on a corpus that is mostly book titles, fuzzy matching produces confident
      nonsense.
    </p>
  </RichTextModule>
</ContentPage>
