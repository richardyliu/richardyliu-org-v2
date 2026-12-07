import { getResearchPosts } from '$lib/content.js';

export const load = () => ({
  title: 'Research',
  description: 'Technical writeups, systems research, and engineering notes by Richard Liu.',
  posts: getResearchPosts()
});
