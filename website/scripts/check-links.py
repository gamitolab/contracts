#!/usr/bin/env python3
"""Check every internal link in a built site.

Usage: python3 -I scripts/check-links.py [dist-dir]

Reads every .html file under dist-dir (default: ./dist), collects each
internal href and src (including srcset entries), and checks that the target
file exists and, when the link has a #fragment, that the target page has an
element with that id (or an <a name>). External links (http, https, mailto,
tel, data, javascript, protocol-relative) are skipped.

Prints one line per broken reference and a summary. Exit code: 0 when nothing
is broken, 1 when anything is broken, 2 on a usage error. Standard library only.
"""

from __future__ import annotations

import os
import sys
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit

SKIP_SCHEMES = ("http:", "https:", "mailto:", "tel:", "data:", "javascript:", "blob:")
LINK_ATTRS = {"href", "src", "srcset", "poster"}


class PageParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.refs: list[tuple[str, str]] = []
        self.ids: set[str] = set()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        for name, value in attrs:
            if value is None:
                continue
            if name == "id" or (tag == "a" and name == "name"):
                self.ids.add(value)
            if name not in LINK_ATTRS:
                continue
            # <link rel="preconnect"> and similar point at origins, not files.
            if tag == "link" and name == "href":
                rel = dict(attrs).get("rel") or ""
                if any(r in rel.split() for r in ("preconnect", "dns-prefetch")):
                    continue
            if name == "srcset":
                for part in value.split(","):
                    url = part.strip().split(" ")[0]
                    if url:
                        self.refs.append((tag, url))
            else:
                self.refs.append((tag, value))

    handle_startendtag = handle_starttag


def is_external(url: str) -> bool:
    lowered = url.strip().lower()
    return lowered.startswith(SKIP_SCHEMES) or lowered.startswith("//")


def resolve(dist: str, page_rel: str, path: str) -> str | None:
    """Return the file a URL path points at, or None if nothing exists."""
    if path.startswith("/"):
        target = os.path.normpath(os.path.join(dist, path.lstrip("/")))
    else:
        base = os.path.dirname(os.path.join(dist, page_rel))
        target = os.path.normpath(os.path.join(base, path))
    if not target.startswith(os.path.normpath(dist)):
        return None
    candidates = [target]
    if path.endswith("/") or os.path.isdir(target):
        candidates = [os.path.join(target, "index.html")]
    else:
        candidates.append(target + ".html")
        candidates.append(os.path.join(target, "index.html"))
    for candidate in candidates:
        if os.path.isfile(candidate):
            return candidate
    return None


def main(argv: list[str]) -> int:
    if len(argv) > 2:
        print(__doc__.strip().splitlines()[2], file=sys.stderr)
        return 2
    dist = os.path.abspath(argv[1] if len(argv) == 2 else "dist")
    if not os.path.isdir(dist):
        print(f"check-links: no such directory: {dist}", file=sys.stderr)
        return 2

    pages: dict[str, PageParser] = {}
    for root, _dirs, files in os.walk(dist):
        for name in files:
            if name.endswith(".html"):
                full = os.path.join(root, name)
                parser = PageParser()
                with open(full, encoding="utf-8") as handle:
                    parser.feed(handle.read())
                pages[full] = parser

    if not pages:
        print(f"check-links: no HTML files under {dist}", file=sys.stderr)
        return 2

    total = 0
    broken: list[str] = []
    for full, parser in sorted(pages.items()):
        page_rel = os.path.relpath(full, dist)
        for tag, raw in parser.refs:
            url = raw.strip()
            if not url or is_external(url):
                continue
            total += 1
            parts = urlsplit(url)
            path = unquote(parts.path)
            fragment = unquote(parts.fragment)
            target = full if path == "" else resolve(dist, page_rel, path)
            if target is None:
                broken.append(f"{page_rel}: <{tag}> {url} -> missing file")
                continue
            if fragment and target.endswith(".html"):
                ids = pages[target].ids if target in pages else set()
                if fragment not in ids:
                    broken.append(f"{page_rel}: <{tag}> {url} -> missing #{fragment}")

    for line in broken:
        print(line)
    print(f"check-links: {len(pages)} pages, {total} internal refs, {len(broken)} broken")
    return 1 if broken else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
