#!/usr/bin/env python3
"""Scan files for personal data before they are shared.

    python3 scripts/privacy_scan.py [path ...]     # default: the whole repository

Always-on checks: e-mail addresses, home-directory paths, .omc paths, UUIDs,
Korean mobile numbers, resident-registration-number format.
Personal strings (real name, employer, ...) come from a local, git-ignored file,
.forbidden.local (one regex per line, '#' starts a comment). Set KR_FORBIDDEN_FILE
to use another path. A missing file only prints a warning.

Exit code: 0 clean, 1 findings.
"""

import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
EXCLUDE_DIRS = {"build", "dist", ".git", "node_modules", "__pycache__", ".omc"}
TEXT_SUFFIXES = {
    ".md", ".py", ".json", ".mjs", ".cjs", ".js", ".ts", ".tsx", ".txt", ".csv",
    ".yml", ".yaml", ".toml", ".sh", ".html", ".htm", ".svg", ".xml", ".gitignore",
}
SCANNER_TEST = "tests/test_privacy_scan.py"  # holds fake samples of every rule on purpose
TEXT_NAMES = {"LICENSE", "NOTICE", ".gitignore"}

EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+")
# Exact addresses only. Placeholder domains (example.com/org), the GitHub
# no-reply domain, and the fake addresses in the injection tests/docs
# (posting_guard fixtures and the lookalike domains the guard must reject).
EMAIL_OK = re.compile(
    r"@(?:example\.(?:com|org)|users\.noreply\.github\.com)$"
    r"|^recruit@company\.com$"  # fake sample in tests/test_plugin_tools.py, test_posting_guard_plugin.py
    r"|@(?:evil\.(?:com|io|example)|careers-example\.net)$"
)
# Home directories: POSIX, WSL (drive mount prefix), and Windows with either slash
# style. Non-ASCII user names are matched on purpose.
HOME_PATH = re.compile(
    r"(?:/mnt/[a-z])?/(?:home|Users)/[^/\s\"'<>$,)|]+"
    r"|[A-Za-z]:[\\/]+Users[\\/]+[^\\/\s\"'<>]+"
)
# Generic placeholder users are fine in docs/tests.
HOME_OK = re.compile(
    r"(?:^|[/\\])(?:home|Users)[\\/]+(?:user|username|you|me|name|<[^>]+>)$"
    r"|^/home/u$",  # fake path in tests/test_guard.py
    re.I,
)
OMC_PATH = re.compile(r"\.omc[/\\]")
UUID = re.compile(r"\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b")
# Mobile numbers (010/011/016-019) and resident-registration-number format.
# Lookarounds instead of \b so digits glued to other digits (long IDs, epoch
# timestamps) do not match.
PHONE = re.compile(r"(?<!\d)01[016789]-?\d{3,4}-?\d{4}(?!\d)")
# Template placeholders such as 010-0000-0000 / 010-1234-5678 are not real numbers.
PHONE_OK = re.compile(r"^01[016789]-?(?:0{3,4}-?0{4}|1234-?5678)$")
RRN = re.compile(r"(?<!\d)\d{6}-[1-4]\d{6}(?!\d)")


def load_forbidden(path=None):
    """Return a compiled regex of personal strings, or None (with a warning) if absent."""
    path = Path(path or os.environ.get("KR_FORBIDDEN_FILE") or HERE / ".forbidden.local")
    if not path.is_file():
        print(f"warning: {path} not found; personal-string check skipped", file=sys.stderr)
        return None
    pats = []
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            pats.append(line)
    return re.compile("|".join(f"(?:{p})" for p in pats)) if pats else None


def scan_text(text, forbidden=None, skip_omc=False, builtin=True):
    """Yield (line_number, rule, matched_text) for one file's text.

    skip_omc: .gitignore legitimately names the ignored .omc folder.
    builtin=False: only the personal-string list runs (for this scanner's own
    test file, which must contain fake samples of every pattern).
    """
    for n, line in enumerate(text.splitlines(), 1):
        if not builtin:
            if forbidden:
                for m in forbidden.finditer(line):
                    yield n, "forbidden", m.group(0)
            continue
        for m in EMAIL.finditer(line):
            if not EMAIL_OK.search(m.group(0)):
                yield n, "email", m.group(0)
        for m in HOME_PATH.finditer(line):
            if not HOME_OK.search(m.group(0)):
                yield n, "home-path", m.group(0)
        for m in ([] if skip_omc else OMC_PATH.finditer(line)):
            yield n, "omc-path", m.group(0)
        for m in UUID.finditer(line):
            yield n, "uuid", m.group(0)
        for m in PHONE.finditer(line):
            if not PHONE_OK.match(m.group(0)):
                yield n, "phone", m.group(0)
        for m in RRN.finditer(line):
            yield n, "rrn", m.group(0)
        if forbidden:
            for m in forbidden.finditer(line):
                yield n, "forbidden", m.group(0)


def is_text_file(path):
    return path.suffix in TEXT_SUFFIXES or path.name in TEXT_NAMES


def iter_files(paths):
    for p in paths:
        p = Path(p)
        if p.is_file():
            # Name a file given directly by its repo path, so the SCANNER_TEST
            # exemption also holds for `privacy_scan.py $(git diff --cached --name-only)`.
            try:
                yield p, p.resolve().relative_to(HERE).as_posix()
            except ValueError:
                yield p, p.name
            continue
        for f in sorted(p.rglob("*")):
            rel = f.relative_to(p)
            if f.is_file() and not (set(rel.parts[:-1]) & EXCLUDE_DIRS):
                yield f, rel.as_posix()


def scan_paths(paths, forbidden=None, only_text=True):
    """Return a list of 'relative/path:line: rule: match' strings."""
    hits = []
    for f, rel in iter_files(paths):
        if only_text and not is_text_file(f):
            continue
        if f.name == ".forbidden.local":
            continue  # the pattern list holds the strings by design
        text = f.read_text(encoding="utf-8", errors="replace")
        for n, rule, match in scan_text(text, forbidden, skip_omc=f.name == ".gitignore",
                                         builtin=rel != SCANNER_TEST):
            hits.append(f"{rel}:{n}: {rule}: {match}")
    return hits


def main(argv):
    paths = argv or [HERE]
    hits = scan_paths(paths, load_forbidden())
    if hits:
        print("\n".join(hits))
        print(f"{len(hits)} finding(s)", file=sys.stderr)
        return 1
    print("clean")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
