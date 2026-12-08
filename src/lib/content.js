/**
 * Content loaders. Everything here runs at prerender time only.
 *
 * The shelf is loaded lazily on purpose: 272 entries of which two have bodies,
 * so eagerly importing 272 compiled markdown components would ship the whole
 * shelf as JavaScript for no benefit — the list comes from a JSON index, and
 * only the two note pages import their markdown.
 */

import shelf from '$content/reading/_index.json';
import articles from '$content/articles.json';
import investments from '$content/investments.json';
import builds from '$content/builds.json';

/** @typedef {{ title: string, author: string, date: string, coverImage: string, slug: string, hasNotes: boolean }} ShelfEntry */
/** @typedef {{ title: string, date: string, slug: string }} Article */
/**
 * @typedef {{
 *   slug: string,
 *   title: string,
 *   author: string,
 *   date: string,
 *   summary: string,
 *   repo?: string,
 *   sections: { id: string, label: string }[]
 * }} ResearchPost
 */

/** Markdown bodies for the shelf entries that have notes. Lazy — see above. */
const readingNotes = import.meta.glob('/src/content/reading/*.md');

/** Research posts: eager frontmatter metadata for /research, lazy bodies for /research/[slug]. */
const researchMeta = import.meta.glob('/src/content/research/*.md', {
  eager: true,
  import: 'metadata'
});
const researchPosts = import.meta.glob('/src/content/research/*.md');

/**
 * The hand-composed pages (/about). Loaded through a glob rather than imported
 * by name for a boring but real reason: SvelteKit writes the `$content` alias
 * into tsconfig `paths`, so a literal
 * `import About from '$content/pages/about.md'` resolves to a file TypeScript
 * then refuses, `.md` not being an extension it can read. Vite types globs for
 * us, so going through one sidesteps the whole problem — and matches how the
 * shelf is already loaded.
 */
const pageModules = import.meta.glob('/src/content/pages/*.md', { eager: true });

/** `2026-08-16` sorts lexically; `August 16, 2026` does not. */
function toTime(/** @type {string} */ date) {
  const t = new Date(date).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/** `August 16, 2026` -> `08.16.2026`, the mono rail's date format. */
export function monoDate(/** @type {string} */ date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return date;
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}.${pad(d.getDate())}.${d.getFullYear()}`;
}

const MONTHS = [
  'Jan.',
  'Feb.',
  'Mar.',
  'Apr.',
  'May',
  'Jun.',
  'Jul.',
  'Aug.',
  'Sep.',
  'Oct.',
  'Nov.',
  'Dec.'
];

/** `2026-12-17` -> `Dec. 17, 2026` */
export function researchDate(/** @type {string} */ date) {
  const m = String(date).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return date;
  return `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** Last path segment of a `/reading/<slug>` style slug. */
function tail(/** @type {string} */ slug) {
  return slug.split('/').filter(Boolean).pop() ?? slug;
}

/** @returns {ShelfEntry[]} newest read first */
export function getShelf() {
  return /** @type {ShelfEntry[]} */ (shelf)
    .slice()
    .sort((a, b) => toTime(b.date) - toTime(a.date));
}

/** The subset that has a page of its own. */
export function getShelfWithNotes() {
  return getShelf().filter((b) => b.hasNotes);
}

/**
 * The article rail on /reading. Titles only — these are saved pieces, not
 * books: no cover, no author line, nothing to link out to. Eagerly imported
 * rather than globbed like the shelf, because the whole file is a hundred-odd
 * short records and there are no bodies to keep out of the bundle.
 *
 * The dates are real — read off the archive's own file listing, which is also
 * why the list stops where it does rather than at today. They are kept on the
 * records and sorted on, but the rail does not print them.
 *
 * @returns {Article[]} newest first
 */
export function getArticles() {
  return /** @type {Article[]} */ (articles)
    .slice()
    .sort((a, b) => toTime(b.date) - toTime(a.date) || a.title.localeCompare(b.title));
}

export function getShelfEntry(/** @type {string} */ slug) {
  return getShelf().find((b) => tail(b.slug) === slug);
}

/**
 * Compiled markdown for one book's notes, or null when the entry is a bare
 * shelf record. Returning null rather than throwing lets the route render the
 * metadata-only case instead of 404ing on a book that genuinely exists.
 */
export async function loadReadingNotes(/** @type {string} */ slug) {
  const key = `/src/content/reading/${slug}.md`;
  const loader = readingNotes[key];
  if (!loader) return null;
  const mod = /** @type {{ default: unknown, metadata?: Record<string, unknown> }} */ (
    await loader()
  );
  return mod;
}

/**
 * One page doc as a component, by filename stem.
 * @param {string} name
 */
export function getPage(name) {
  const mod = /** @type {{ default: import('svelte').Component } | undefined} */ (
    pageModules[`/src/content/pages/${name}.md`]
  );
  if (!mod) throw new Error(`Missing page: ${name}.md`);
  return mod.default;
}

/**
 * The section rail a page doc declares for itself, in its `<script module>`
 * block. It lives next to the prose rather than in the route so that adding a
 * section is one edit in one file — the rail and the copy it points at cannot
 * disagree about what exists.
 *
 * @param {string} name
 * @returns {{ id: string, label: string }[]}
 */
export function getPageSections(name) {
  const mod = /** @type {{ SECTIONS?: { id: string, label: string }[] } | undefined} */ (
    pageModules[`/src/content/pages/${name}.md`]
  );
  if (!mod) throw new Error(`Missing page: ${name}.md`);
  return mod.SECTIONS ?? [];
}

/**
 * The hardware on /building, in the order the file lists them. Unsorted on
 * purpose: unlike the shelf and the portfolio there is no date on these, and
 * the sequence in the file is the author's own running order.
 *
 * @returns {{ slug: string, image: string, caption: string, alt: string }[]}
 */
export function getBuilds() {
  return builds;
}

export function getInvestments() {
  return /** @type {{name: string, description: string, year: number, via: string, url: string}[]} */ (
    investments
  )
    .slice()
    .sort((a, b) => b.year - a.year || a.name.localeCompare(b.name));
}

/** @returns {ResearchPost[]} newest first */
export function getResearchPosts() {
  return Object.entries(researchMeta)
    .map(([file, raw]) => {
      const slug = file.split('/').pop()?.replace(/\.md$/, '') ?? '';
      const meta = /** @type {Partial<ResearchPost>} */ (raw ?? {});
      return {
        slug,
        title: meta.title ?? slug,
        author: meta.author ?? 'Richard Liu',
        date: meta.date ?? '',
        summary: meta.summary ?? '',
        repo: meta.repo,
        sections: Array.isArray(meta.sections) ? meta.sections : []
      };
    })
    .sort((a, b) => toTime(b.date) - toTime(a.date) || a.title.localeCompare(b.title));
}

export function getResearchPost(/** @type {string} */ slug) {
  return getResearchPosts().find((p) => p.slug === slug);
}

export async function loadResearchPost(/** @type {string} */ slug) {
  const key = `/src/content/research/${slug}.md`;
  const loader = researchPosts[key];
  if (!loader) return null;
  const mod = /** @type {{ default: import('svelte').Component, metadata?: Partial<ResearchPost> }} */ (
    await loader()
  );
  return mod;
}
