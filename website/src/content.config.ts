import { defineCollection } from 'astro:content';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema, i18nSchema } from '@astrojs/starlight/schema';

export const collections = {
  docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
  // Starlight reads UI strings from an `i18n` collection. The site is English only and keeps
  // Starlight's built-in strings, so the collection holds one empty `en` entry. An inline loader
  // avoids an empty `src/content/i18n/` directory, which Astro reports as a build warning.
  i18n: defineCollection({
    loader: {
      name: 'contracts-i18n',
      load: async ({ store, parseData }) => {
        store.clear();
        store.set({ id: 'en', data: await parseData({ id: 'en', data: {} }) });
      },
    },
    schema: i18nSchema(),
  }),
};
