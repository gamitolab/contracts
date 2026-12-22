// What the side menu, the phone menu and the top bar say about a group of pages, keyed by the group's label in
// astro.config.mjs. A group without an owner stays neutral.

/** Blue is the native app, amber is React: the same two colours as everywhere else on the site. */
export const OWNERS: Record<string, 'host' | 'react'> = { 'Native app': 'host', React: 'react' };

/** A small tag next to the name of a group. */
export const TAGS: Record<string, string> = { Learn: 'Boards' };

/** The boards, in reading order: the ids of their pages. */
export const BOARDS = ['learn/generate', 'learn/calls', 'learn/who-answers', 'learn/early-calls', 'learn/values', 'learn/threads'];
