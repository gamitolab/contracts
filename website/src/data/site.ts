// Single source for what the site is called, where it lives and whether the package exists yet.
// astro.config.mjs reads this file; nothing else spells the address.

export const SITE_TITLE = 'Contracts';
export const SITE_DESCRIPTION = 'Typed two-way contracts between native code and React.';

/** Public address of the site. Override at build time with SITE_URL. */
export const DEFAULT_SITE_URL = 'https://contracts.gamitolab.com';

/**
 * Turn to true once the package is on npm. While false, every page shows the "Preview" notice
 * (src/components/overrides/Banner.astro). When true, no notice is rendered at all.
 */
export const PACKAGES_PUBLISHED = false;
