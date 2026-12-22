// Single source for where the library is distributed.
import library from '../../../package.json';

/** The npm package. */
export const PACKAGE = library.name;

/** The version the documentation describes, read from the library's own package.json. */
export const VERSION: string = library.version;

/** The public source repository. */
export const REPOSITORY_URL = library.repository.url.replace(/^git\+|\.git$/g, '');

/** A file or a folder of the repository, on its main branch. */
export const inRepository = (path: string) => `${REPOSITORY_URL}/tree/main/${path}`;
