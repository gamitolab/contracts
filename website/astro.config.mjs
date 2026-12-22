import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { DEFAULT_SITE_URL, SITE_DESCRIPTION, SITE_TITLE } from './src/data/site.ts';

// Public address of the site: canonical links, the sitemap and the absolute URL of the social card.
// The default lives in src/data/site.ts; set SITE_URL when building for another address.
const site = (process.env.SITE_URL || DEFAULT_SITE_URL).replace(/\/+$/, '');
const socialCard = `${site}/social-card.png`;
const socialAlt = `${SITE_TITLE}: ${SITE_DESCRIPTION}`;

export default defineConfig({
  site,
  integrations: [
    starlight({
      title: SITE_TITLE,
      description: SITE_DESCRIPTION,
      logo: { src: './src/assets/mark.svg', alt: '' },
      customCss: ['./src/styles/theme.css'],
      components: {
        Banner: './src/components/overrides/Banner.astro',
        Header: './src/components/overrides/Header.astro',
        Hero: './src/components/overrides/Hero.astro',
        MobileMenuFooter: './src/components/overrides/MobileMenuFooter.astro',
        MobileMenuToggle: './src/components/overrides/MobileMenuToggle.astro',
        MobileTableOfContents: './src/components/overrides/MobileTableOfContents.astro',
        PageTitle: './src/components/overrides/PageTitle.astro',
        Search: './src/components/overrides/Search.astro',
        Sidebar: './src/components/overrides/Sidebar.astro',
        TableOfContents: './src/components/overrides/TableOfContents.astro',
      },
      head: [
        { tag: 'meta', attrs: { property: 'og:image', content: socialCard } },
        { tag: 'meta', attrs: { property: 'og:image:width', content: '1200' } },
        { tag: 'meta', attrs: { property: 'og:image:height', content: '630' } },
        { tag: 'meta', attrs: { property: 'og:image:alt', content: socialAlt } },
        { tag: 'meta', attrs: { name: 'twitter:image', content: socialCard } },
        { tag: 'meta', attrs: { name: 'twitter:image:alt', content: socialAlt } },
        { tag: 'meta', attrs: { name: 'theme-color', content: '#f6f7f9', media: '(prefers-color-scheme: light)' } },
        { tag: 'meta', attrs: { name: 'theme-color', content: '#12161d', media: '(prefers-color-scheme: dark)' } },
        { tag: 'link', attrs: { rel: 'preconnect', href: 'https://fonts.googleapis.com' } },
        {
          tag: 'link',
          attrs: {
            rel: 'stylesheet',
            href: 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=JetBrains+Mono:wght@400;500&family=Space+Grotesk:wght@500;600;700&display=swap',
          },
        },
      ],
      expressiveCode: {
        themes: ['github-light', 'github-dark'],
        styleOverrides: {
          borderRadius: '10px',
          borderWidth: '1.5px',
          borderColor: 'var(--ct-ink)',
          frames: { frameBoxShadowCssValue: '4px 4px 0 var(--ct-ink)' },
        },
      },
      // The owner colour of a group (blue: the native app, amber: React) is keyed by its label in
      // src/data/navigation.ts.
      sidebar: [
        {
          label: 'Start',
          items: [
            { label: 'Introduction', slug: 'start/introduction' },
            { label: 'Your first contract', slug: 'start/first-contract' },
            { label: 'Examples', slug: 'start/examples' },
          ],
        },
        {
          label: 'Set up',
          items: [
            { label: 'Pick your setup', slug: 'setup/overview' },
            { label: 'React Native', slug: 'setup/react-native' },
            { label: 'Nitro UI', slug: 'setup/nitro-ui' },
            { label: 'Expo Brownfield', slug: 'setup/expo-brownfield' },
            { label: 'React Native Brownfield', slug: 'setup/react-native-brownfield' },
            { label: 'Another host', slug: 'setup/other-hosts' },
          ],
        },
        {
          label: 'Contracts',
          items: [
            { label: 'Write a contract', slug: 'contracts/write' },
            { label: 'Generate the code', slug: 'contracts/generate' },
            { label: 'Change a contract', slug: 'contracts/change' },
          ],
        },
        {
          label: 'Native app',
          items: [
            { label: 'Provide a contract', slug: 'native/provide' },
            { label: 'Call React', slug: 'native/call-react' },
          ],
        },
        {
          label: 'React',
          items: [
            { label: 'Call the app', slug: 'react/call-the-app' },
            { label: 'Provide a contract', slug: 'react/provide' },
          ],
        },
        {
          label: 'In practice',
          items: [
            { label: 'Before React is ready', slug: 'practice/before-react-is-ready' },
            { label: 'Several screens', slug: 'practice/several-screens' },
            { label: 'When a call fails', slug: 'practice/failures' },
            { label: 'Recipes', slug: 'practice/recipes' },
            { label: 'Test your code', slug: 'practice/testing' },
          ],
        },
        {
          label: 'Learn',
          items: [
            { label: 'One interface, three languages', slug: 'learn/generate' },
            { label: 'A call in each direction', slug: 'learn/calls' },
            { label: 'Who answers', slug: 'learn/who-answers' },
            { label: 'A call that comes too early', slug: 'learn/early-calls' },
            { label: 'A value that changes', slug: 'learn/values' },
            { label: 'Two threads', slug: 'learn/threads' },
          ],
        },
        {
          label: 'Reference',
          items: [
            { label: 'Contract language', slug: 'reference/contract-language' },
            { label: 'Command line', slug: 'reference/command' },
            { label: 'Swift', slug: 'reference/swift' },
            { label: 'Kotlin', slug: 'reference/kotlin' },
            { label: 'React', slug: 'reference/react' },
            { label: 'Errors', slug: 'reference/errors' },
            { label: 'Threads', slug: 'reference/threads' },
            { label: 'The generated module', slug: 'reference/generated-module' },
            { label: 'Versions and limits', slug: 'reference/versions' },
          ],
        },
        { label: 'Troubleshooting', slug: 'troubleshooting' },
      ],
    }),
  ],
});
