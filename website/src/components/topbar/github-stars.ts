// The star count of the repository, read once per browser session.
// A count is cached in sessionStorage for the rest of the session; a failure only for five minutes, so a
// request cut short (a reload, a flaky network) does not hide the count for the whole session.
// Two links on one page (bar and menu) share one request. No token is sent: a private repository
// answers 404 and the link simply shows no count.
const KEY = 'ct-gh-stars';

type Cached = { n: number | null; at: number };

const RETRY_AFTER = 5 * 60 * 1000;

let pending: Promise<number | null> | undefined;

const read = (): Cached | undefined => {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    if (v && Number.isFinite(v.n)) return v;
    if (v && v.n === null && Date.now() - v.at < RETRY_AFTER) return v;
  } catch {
    /* storage unavailable or damaged: ask again */
  }
  return undefined;
};

const write = (c: Cached) => {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    /* storage unavailable: the answer lasts for this page only */
  }
};

/** The stargazers count of `repo` ("owner/name"), or null when unknown (private, offline, rate limited). */
export function loadStars(repo: string): Promise<number | null> {
  const cached = read();
  if (cached) return Promise.resolve(cached.n);
  pending ??= fetch(`https://api.github.com/repos/${repo}`, { headers: { Accept: 'application/vnd.github+json' } })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => (j && Number.isFinite(j.stargazers_count) ? (j.stargazers_count as number) : null))
    .catch(() => null)
    .then((n) => {
      write({ n, at: Date.now() });
      return n;
    });
  return pending;
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
export const formatStars = (n: number) => compact.format(n);
