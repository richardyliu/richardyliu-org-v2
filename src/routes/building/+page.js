import { getBuilds } from '$lib/content.js';

export const load = () => ({
  title: 'Building',
  description:
    'Robots, hardware and the software around them, from LEGO and early 3D printers to three FRC seasons with Team 6353.',
  builds: getBuilds()
});
