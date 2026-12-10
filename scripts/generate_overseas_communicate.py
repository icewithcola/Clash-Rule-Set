#!/usr/bin/env python3
"""Generate overseasCommunicate.yaml from v2fly/domain-list-community.

Fetches the upstream `discord` and `twitter` lists (resolving any `include:`
directives recursively), converts `full:` entries to exact domains and
`domain:` / bare entries to `+.` wildcard domains, merges local supplemental
rules, deduplicates per section, and writes `overseasCommunicate.yaml`.
"""
import sys
import urllib.error
import urllib.request
from pathlib import Path

BASE_URL = "https://raw.githubusercontent.com/v2fly/domain-list-community/master/data"

SECTIONS: list[tuple[str, str]] = [
    ("Discord", "discord"),
    ("Twitter", "twitter"),
]

# Local additions not present in upstream lists.
SUPPLEMENTAL_DOMAINS: dict[str, list[str]] = {
    "Twitter": [
        "+.twimg.co",
        "+.twimg.org",
    ],
}


def fetch_text(url: str) -> str:
    """Fetch plain text from a URL, exiting on network errors."""
    print(f"Fetching {url}...")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=30) as response:
            return response.read().decode("utf-8")
    except urllib.error.URLError as e:
        print(f"Error fetching {url}: {e}")
        sys.exit(1)


def parse_v2fly_list(name: str, visited: set[str] | None = None) -> list[str]:
    """Parse a v2fly domain-list-community data file into Clash domain rules."""
    if visited is None:
        visited = set()
    if name in visited:
        return []
    visited.add(name)

    text = fetch_text(f"{BASE_URL}/{name}")
    domains: list[str] = []

    for raw in text.splitlines():
        # Strip inline comments and whitespace.
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue

        # Drop trailing attribute tags such as `@ads` or `@!cn`.
        entry = line.split()[0]

        if entry.startswith("include:"):
            included = entry.removeprefix("include:")
            domains.extend(parse_v2fly_list(included, visited))
        elif entry.startswith(("regexp:", "keyword:")):
            continue
        elif entry.startswith("full:"):
            domains.append(entry.removeprefix("full:"))
        elif entry.startswith("domain:"):
            domains.append(f"+.{entry.removeprefix('domain:')}")
        else:
            domains.append(f"+.{entry}")

    return domains


def deduplicate(items: list[str]) -> list[str]:
    """Deduplicate items while preserving first-seen order."""
    return list(dict.fromkeys(items))


def write_ruleset(path: Path, sections: list[tuple[str, list[str]]]) -> None:
    """Write Clash domain-behavior payload YAML."""
    total = 0
    with open(path, "w", encoding="utf-8") as f:
        f.write("payload:\n")
        for idx, (label, domains) in enumerate(sections):
            if idx > 0:
                f.write("\n")
            f.write(f"# {label}\n")
            for domain in domains:
                f.write(f"  - '{domain}'\n")
                total += 1
    print(f"Successfully wrote {total} domains to {path}.")


def main() -> None:
    sections: list[tuple[str, list[str]]] = []
    for label, upstream_name in SECTIONS:
        domains = parse_v2fly_list(upstream_name)
        domains.extend(SUPPLEMENTAL_DOMAINS.get(label, []))
        unique_domains = deduplicate(domains)
        print(f"  {label}: {len(unique_domains)} domains")
        sections.append((label, unique_domains))

    output = Path(__file__).resolve().parent.parent / "overseasCommunicate.yaml"
    write_ruleset(output, sections)


if __name__ == "__main__":
    main()
