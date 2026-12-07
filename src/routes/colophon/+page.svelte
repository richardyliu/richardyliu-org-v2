<script>
  import ContentPage from '$lib/components/ContentPage.svelte';
  import RichTextModule from '$lib/components/RichTextModule.svelte';

  const SECTIONS = [
    { id: 'type', label: 'Type' },
    { id: 'system', label: 'System' }
  ];
</script>

<ContentPage title="Colophon" sections={SECTIONS}>
  <RichTextModule id="type" index="01" half heading="Type">
    <p>
      Set uniformly in KP Duo Sans — six self-hosted weights and italics (400, 400 italic,
      500, 600, 700, and 700 italic) carrying every heading, paragraph, label, button,
      and tabular index on a warm-stone <code>#e5e3e0</code> canvas with <code>#171920</code>
      ink and <code>#1a6193</code> accents.
    </p>
    <p>
      Han characters fall through cleanly to system CJK sans — PingFang SC, Hiragino Sans GB,
      and Noto Sans CJK SC — while numerals for dates, counts, and section markers use
      tabular lining figures.
    </p>
  </RichTextModule>

  <RichTextModule id="system" index="02" half heading="System">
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
    <p>
      The landing canvas (kept behind <code>LANDING_ENABLED</code>) renders five seeded 2D
      scenes with hairline strokes and no fills, holding a fixed frame under
      <em>prefers-reduced-motion</em> and stopping in background tabs.
    </p>
  </RichTextModule>
</ContentPage>
