import { error } from '@sveltejs/kit';
import { getResearchPost, getResearchPosts, loadResearchPost } from '$lib/content.js';

export const entries = () => getResearchPosts().map((p) => ({ slug: p.slug }));

export const load = async ({ params }) => {
  const post = getResearchPost(params.slug);
  if (!post) error(404, 'Not found');
  const mod = await loadResearchPost(params.slug);
  if (!mod) error(404, 'Not found');
  return {
    title: post.title,
    description: post.summary || `${post.title} — ${post.author}`,
    post,
    component: mod.default
  };
};
