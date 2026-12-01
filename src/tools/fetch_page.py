#!/usr/bin/env python3
"""GET a page with an honest User-Agent, robots.txt enforced (web-research.md).

WebFetch cannot save a page to a file, and the posting flow needs the raw
page in a temp file so posting_guard.py can strip hidden blocks before
anything is read. This script is that download. It exists as a script,
rather than as a documented curl command, so that the workflow's grant can
name `python fetch_page.py` instead of `curl`: a curl grant with a free tail
is also an upload channel, this is not.

Properties, each pinned by tests/test_fetch_page.py:

  * Honest. Every request carries robots_check.USER_AGENT
    (`chwijun-kit/<version> (+https://github.com/Moominci/chwijun-kit)`);
    there is no browser User-Agent and no second attempt with other headers.
  * GET only. The curl argv is fixed; there is no code path that sends a
    request body, a form, or a file, and the URL comes after `--` so it can
    never be parsed as an option. curl is required: without it the script
    exits 2 before any request.
  * http(s) only. Any other scheme exits 2 before anything else happens.
  * robots.txt is enforced, not advised. robots_check.gate() runs before each
    GET, including redirect targets, and a non-zero gate exits 1 with its
    message; no flag skips it. A robots.txt that cannot be read with the
    honest User-Agent counts as "not allowed" (fail closed).
  * A site that blocks the request is not worked around. HTTP 401, 403 or
    429, or a firewall/CAPTCHA page in place of the content, exits 4 with a
    message asking the user to open the page in a browser and paste the
    text. Nothing is saved.
  * Sites whose terms of use forbid automated collection are never
    requested: the hosts in DEFAULT_TERMS_BLOCKED below and their subdomains
    exit 3 before robots.txt is read, redirect targets included. The host is
    compared the way curl reads it (robots_check.url_host: full-width
    letters and dots, trailing dot, case); a host that cannot be read safely
    (%-escapes, a backslash in the authority, non-ASCII letters such as an
    IDN, an IP literal in brackets) exits 2. The workflow gives the user the
    link instead.
  * No internal addresses (SSRF). Before each hop, redirects included, every
    address the host resolves to must be public (robots_check.vetted_ip):
    loopback, private, link-local (169.254.169.254), reserved, multicast and
    unspecified addresses exit 2, and curl is pinned to the checked IP with
    --resolve so a second DNS answer cannot redirect the request.
  * Fetched content never lands in the workspace. --out must resolve under
    the system temp directory (tempfile.gettempdir(), the default location),
    and a path inside a workspace is refused as well.
  * Bounded: 45 s, 5 redirects, 10 MB, the size cap applied after
    Content-Encoding is undone.

Usage:
  python3 fetch_page.py <url> [--out PATH] [--text] [--max-chars N]

Prints `HTTP <code> size=<bytes> saved=<path>` and exits 0 for any other
status (404 and 5xx included: the status is information for the escalation
order). With --text, also prints the tag-stripped page text
(script/style/noscript/svg and comments removed, entities unescaped,
whitespace folded), capped at --max-chars (default 6000), after a
`--- text ---` line. A saved body that is not valid UTF-8 is decoded by the
charset the page declares (page_decode.py).

Exit codes: 0 fetched; 1 refused by robots policy, or robots.txt unreadable
(go to escalation step 4); 2 usage or transport error, or --out inside the
workspace or outside the temp directory, a host that cannot be read
safely, an internal address, or curl missing; 3 blocked by site
terms (the host forbids automated collection; give the user the link);
4 blocked by the site (401/403/429, firewall or CAPTCHA page; ask the user
to open the page in a browser and paste the text, do not retry).
"""

import argparse
import hashlib
import html
import os
import re
import shutil
import string
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import quote, urljoin, urlsplit

sys.path.insert(0, str(Path(__file__).resolve().parent))
from page_decode import decode_page  # noqa: E402
from robots_check import USER_AGENT, gate, resolve_arg, url_host, vetted_ip  # noqa: E402

# chwijun-kit: data lives in the user's workspace folder, not next to the script.
# Run the tools from that folder, or point KR_JOB_WORKSPACE at it.
ROOT = Path(os.environ.get("KR_JOB_WORKSPACE") or os.getcwd()).resolve()
ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
ACCEPT_LANGUAGE = "en-GB,en;q=0.9"
TIMEOUT_SECONDS = 45
MAX_REDIRECTS = 5
MAX_BYTES = 10 * 1024 * 1024


def build_curl_argv(url: str, out: Path, headers: Path, timeout: float, pin: str) -> list:
    """One GET without automatic redirects, so the next hop can be gated.
    `pin` (host:port:ip, robots_check.resolve_arg) fixes the address curl connects to."""
    return [
        "curl", "-sS",
        "--max-redirs", "0",
        "--resolve", pin,
        "--max-time", str(timeout),
        "--max-filesize", str(MAX_BYTES),
        "--compressed",
        "-A", USER_AGENT,
        "-H", f"Accept: {ACCEPT}",
        "-H", f"Accept-Language: {ACCEPT_LANGUAGE}",
        "-D", str(headers),
        "-o", str(out),
        "-w", "%{http_code}",
        "--", url,
    ]


def _location(header_text: str) -> str | None:
    """Read Location from the final response (a proxy may add an earlier one)."""
    for block in reversed(re.split(r"\r?\n\r?\n", header_text)):
        if not block.startswith("HTTP/"):
            continue
        for line in block.splitlines():
            if line.lower().startswith("location:"):
                return line.partition(":")[2].strip()
        break
    return None


def fetch_with_curl(url: str, out: Path, timeout: float, pin: str) -> tuple[int, str | None]:
    fd, header_name = tempfile.mkstemp(prefix=".fetch_page_headers.")
    os.close(fd)  # curl must be able to open it on Windows too
    headers = Path(header_name)
    try:
        proc = subprocess.run(
            build_curl_argv(url, out, headers, timeout, pin),
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=timeout + 15,
        )
        if proc.returncode != 0:
            raise RuntimeError(f"curl exit {proc.returncode}: {proc.stderr.strip()}")
        code = int(proc.stdout.strip())
        location = _location(headers.read_text(encoding="iso-8859-1"))
    finally:
        headers.unlink(missing_ok=True)
    if out.stat().st_size > MAX_BYTES:
        raise RuntimeError(f"response exceeds {MAX_BYTES} bytes after decompression")
    return code, location


def strip_tags(markup: str, limit: int) -> str:
    """Plain text from HTML: drop script/style/noscript/svg and comments, strip
    tags, unescape entities, fold whitespace. Modern sites embed copy inside
    JSON blobs, so stray attribute fragments around real text are normal."""
    text = re.sub(r"(?is)<(script|style|noscript|svg)[^>]*>.*?</\1>", " ", markup)
    text = re.sub(r"(?s)<!--.*?-->", " ", text)
    text = html.unescape(re.sub(r"(?s)<[^>]+>", " ", text))
    text = re.sub(r"[ \t\xa0]+", " ", text)
    text = re.sub(r"\n\s*\n+", "\n", text).strip()
    return text[:limit]


def _default_out(url: str) -> Path:
    digest = hashlib.sha1(url.encode("utf-8")).hexdigest()[:12]
    return Path(tempfile.gettempdir()) / f"fetch_page_{digest}.html"


# Hosts whose terms of use forbid automated collection (chwijun-kit). The
# plugin never opens them, whatever robots.txt says; the PreToolUse hook
# (plugin/hooks/guard.py) refuses WebFetch, curl and wget on its own copy of
# this list, which tests/test_terms_blocked.py keeps equal to this one.
DEFAULT_TERMS_BLOCKED = {
    "saramin.co.kr": "사람인: 사람인 기업회원 약관 제23조 ③이 자동 수집을 금지",
    "jumpit.saramin.co.kr": "점핏: 사람인이 운영하는 하위 도메인이라 사람인 기업회원 약관 제23조 ③(자동 수집 금지)을 따름",
    "catch.co.kr": "캐치: 이용약관 제19조 ⑤ 10·11호가 스크립트·봇·크롤러의 자동 수집과 웹 크롤링을 금지 (2026-11-24 확인)",
    "linkedin.com": "LinkedIn: robots.txt가 Disallow: /, User Agreement 8.2가 봇·스크래핑을 금지 (2026-11-24 확인)",
    "wanted.co.kr": "원티드: 개인회원 약관(2026-08-06 시행) 제19조 7항이 매크로·봇·스크래퍼 등 자동화 수단의 게시물 수집을 금지 (2026-11-24 확인)",
    "rememberapp.co.kr": "리멤버: 약관(2026-09-24 시행) 제13조 ① 24호가 자동화 수단 수집을 금지, 검색엔진의 통상 인덱싱만 예외 (2026-11-24 확인)",
}


def blocked_by_terms(url: str):
    """The blocked domain `url` belongs to (the domain or a subdomain), or None.
    The most specific listed domain wins (jumpit.saramin.co.kr over saramin.co.kr).
    A host url_host cannot read is None here; vetted_ip refuses it next."""
    host = url_host(url) or ""
    for domain in sorted(DEFAULT_TERMS_BLOCKED, key=len, reverse=True):
        if host == domain or host.endswith("." + domain):
            return domain
    return None


def _terms_refusal(url: str, domain: str) -> str:
    return (
        f"fetch_page: refused - blocked by site terms: {domain} forbids automated collection "
        f"in its terms of use, so this page is not opened ({url}). "
        f"Reason: {DEFAULT_TERMS_BLOCKED.get(domain, '')}. Give the user the link "
        "to open it themselves."
    )


# A response that is an access block rather than the page. Statuses first;
# then markers of firewall and CAPTCHA pages that some sites serve with 200
# or 503. Title markers are checked on the <title> only, so a posting that
# merely mentions "access denied" in its text is not mistaken for a block.
BLOCK_STATUSES = (401, 403, 429)
BLOCK_TITLE_MARKERS = (
    "just a moment", "attention required", "access denied", "request rejected",
    "captcha", "are you a robot", "are you human", "robot check", "bot verification",
    "보안문자", "보안 문자", "자동입력 방지", "자동 입력 방지", "접근이 차단", "접근 차단",
)
BLOCK_BODY_MARKERS = (
    "_cf_chl_opt", "cf-browser-verification", "_incapsula_resource",
    "incapsula incident id", "the requested url was rejected",
)
SMALL_PAGE = 20000  # a page this small that mentions a CAPTCHA is the CAPTCHA


def site_block(code: int, body: bytes):
    """Why this response is the site refusing the request, or None."""
    if code in BLOCK_STATUSES:
        return f"HTTP {code}"
    text = decode_page(body[:65536]).lower()  # EUC-KR block pages carry 보안문자 too
    m = re.search(r"<title[^>]*>(.*?)</title>", text, re.S)
    title = html.unescape(m.group(1)).strip() if m else ""
    for marker in BLOCK_TITLE_MARKERS:
        if marker in title:
            # The marker, never the title: the title is page text and must not reach the agent.
            return f"HTTP {code}, 차단 페이지(제목에 '{marker}' 표시)"
    for marker in BLOCK_BODY_MARKERS:
        if marker in text:
            return f"HTTP {code}, 방화벽 차단 페이지"
    if len(body) < SMALL_PAGE and "captcha" in text:
        return f"HTTP {code}, CAPTCHA 페이지"
    return None


def _block_refusal(url: str, why: str) -> str:
    return (
        f"fetch_page: 사이트가 자동 요청을 막았습니다({why}): {url}\n"
        "다른 User-Agent나 헤더로 다시 시도하지 않습니다. 저장한 파일도 없습니다. "
        "사용자에게 이 링크를 브라우저에서 직접 열어 공고 본문을 복사해 붙여 넣어 달라고 요청하세요."
    )


WORKSPACE_MARKERS = ("profile", "job_scraper", "job_search_tracker.csv", "applications")


# --- workspace write check: kept identical to posting_guard.py --------------
def _has_marker(folder: Path) -> bool:
    """True when `folder` holds a workspace marker under its exact name.

    Exact name, read from the directory listing: on a case-insensitive file
    system (macOS) `/applications` "exists" because of `/Applications`, which
    would turn every path on the machine into a workspace path. A marker that
    exists but whose folder cannot be listed counts (fail closed).
    """
    for marker in WORKSPACE_MARKERS:
        try:
            os.lstat(os.path.join(folder, marker))
        except (FileNotFoundError, NotADirectoryError):
            continue
        except OSError:
            return True  # cannot tell: fail closed
        try:
            if marker in os.listdir(folder):
                return True
        except OSError:
            return True
    return False


def _workspace_root(start: Path):
    """The nearest folder at or above `start` that carries a marker, or None."""
    for folder in (start, *start.parents):
        if _has_marker(folder):
            return folder
    return None


def _inside_repo(path: Path) -> bool:
    """True when writing `path` could land inside a user workspace.

    Refuses when any of these holds, and on any unexpected OSError:
      * the target is itself a symlink (dangling ones included: writing
        through one creates the file wherever it points) or a hard link;
      * a folder above the target - spelled as given, normalised, or with
        every symlink resolved - carries a workspace marker, so
        `../ws/profile/x` from outside and a link into the workspace are
        caught whatever the current folder is;
      * a folder above the target is the workspace root: the nearest marked
        folder at or above ROOT (the current folder or KR_JOB_WORKSPACE), so
        a run from `<ws>/applications/a` still protects `<ws>`. Compared with
        samefile, which sees through case differences and symlinks.

    A plain temp folder (`mkdtemp(prefix="krjs-")`) has no marker above it,
    so the standard scratchpad flow keeps working.
    """
    try:
        candidate = path.expanduser()
        if not candidate.is_absolute():
            candidate = Path.cwd() / candidate
        if os.path.lexists(candidate):
            st = os.lstat(candidate)
            if os.path.islink(candidate) or (not os.path.isdir(candidate) and st.st_nlink > 1):
                return True
        root = _workspace_root(ROOT)
        chains = (candidate, Path(os.path.abspath(candidate)), candidate.resolve())
        for chain in chains:
            for folder in chain.parents:
                if _has_marker(folder):
                    return True
                if root is None:
                    continue
                try:
                    if os.path.samefile(folder, root):
                        return True
                except (FileNotFoundError, NotADirectoryError):
                    continue
        return False
    except (OSError, RuntimeError, ValueError):
        return True  # cannot tell: fail closed
# -----------------------------------------------------------------------------


def _force_utf8_output() -> None:
    """Write UTF-8 whatever the host's default encoding is.

    A piped stdout on Windows defaults to the ANSI code page (cp1252 on most
    Western installs), so printing a page with characters outside it raised
    UnicodeEncodeError before the workflow saw any output.
    """
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)  # absent on a StringIO under test
        if reconfigure:
            reconfigure(encoding="utf-8")


def main(argv=None) -> int:
    _force_utf8_output()
    parser = argparse.ArgumentParser(
        prog="fetch_page.py",
        description="GET a page with an honest User-Agent (robots.txt enforced); see module docstring.",
    )
    parser.add_argument("url")
    parser.add_argument("--out", type=Path, default=None,
                        help="where to save the body (default: system temp dir; never inside the workspace)")
    parser.add_argument("--text", action="store_true", help="also print the tag-stripped text")
    parser.add_argument("--max-chars", type=int, default=6000, help="cap for --text (default 6000)")
    args = parser.parse_args(argv)

    scheme = urlsplit(args.url).scheme.lower()
    if scheme not in ("http", "https"):
        print(f"fetch_page: only http(s) URLs are fetched, got scheme {scheme!r}", file=sys.stderr)
        return 2

    domain = blocked_by_terms(args.url)
    if domain:
        print(_terms_refusal(args.url, domain))
        return 3

    out = args.out if args.out is not None else _default_out(args.url)
    temp_root = Path(tempfile.gettempdir()).resolve()
    if temp_root not in out.expanduser().resolve().parents:
        print(
            f"fetch_page: --out는 시스템 임시 폴더({temp_root}) 아래에만 쓸 수 있습니다: {out}. "
            "가져온 내용은 믿을 수 없는 데이터이므로 다른 위치에 쓰지 않습니다. "
            "tempfile.mkdtemp()로 만든 임시 폴더 안의 경로를 쓰세요.",
            file=sys.stderr,
        )
        return 2
    if _inside_repo(out):
        print(
            f"fetch_page: refusing to write inside the workspace ({out}); fetched content is "
            "untrusted and belongs in the temp directory",
            file=sys.stderr,
        )
        return 2
    if not shutil.which("curl"):
        print(
            "fetch_page: curl이 필요합니다. curl은 macOS, Windows 10 이후, 대부분의 Linux에 기본으로 "
            "들어 있습니다. curl을 설치하거나, 사용자에게 이 링크를 브라우저에서 열어 본문을 붙여 넣어 "
            "달라고 요청하세요.",
            file=sys.stderr,
        )
        return 2

    try:
        current = args.url
        deadline = None
        for redirects in range(MAX_REDIRECTS + 1):
            scheme = urlsplit(current).scheme.lower()
            if scheme not in ("http", "https"):
                raise ValueError(f"redirect target must be http(s), got scheme {scheme!r}")
            domain = blocked_by_terms(current)
            if domain:
                print(_terms_refusal(args.url, domain))  # never `current`: a redirect target is page-chosen text
                return 3
            pin = resolve_arg(*vetted_ip(current))  # ValueError (exit 2) for an internal address
            rc, message = gate(current)
            print(message)
            if rc != 0:
                print(
                    "fetch_page: robots.txt가 이 경로를 허락하지 않거나, 정직한 User-Agent로 "
                    "robots.txt를 읽지 못했습니다(읽지 못하면 허락하지 않은 것으로 봅니다). "
                    "이 페이지는 받지 않습니다. 다른 방법으로 같은 주소를 다시 받지 말고 "
                    "escalation step 4(회사 자체 공고 검색)로 가거나, 사용자에게 브라우저에서 "
                    "열어 본문을 붙여 넣어 달라고 요청하세요."
                )
                return 1
            if deadline is None:
                deadline = time.monotonic() + TIMEOUT_SECONDS
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("fetch exceeded the time limit")
            out.parent.mkdir(parents=True, exist_ok=True)
            fd, body_name = tempfile.mkstemp(dir=out.parent, prefix=".fetch_page.", suffix=".tmp")
            os.close(fd)  # curl may reopen the path on Windows
            body = Path(body_name)
            try:
                code, location = fetch_with_curl(current, body, remaining, pin)
                if code in (301, 302, 303, 307, 308) and location:
                    if redirects == MAX_REDIRECTS:
                        raise RuntimeError(f"more than {MAX_REDIRECTS} redirects")
                    # Encode the header's raw bytes before resolving; preserve Unicode in the base URL.
                    current = urljoin(current, quote(location, encoding="iso-8859-1", safe=string.punctuation))
                    continue
                why = site_block(code, body.read_bytes())
                if why:
                    print(_block_refusal(args.url, why))
                    return 4
                os.replace(body, out)
                status = f"HTTP {code} size={out.stat().st_size}"
                break
            finally:
                body.unlink(missing_ok=True)
    except Exception as exc:  # transport failures of any shape: report, exit 2
        print(f"fetch_page: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2

    print(f"{status} saved={out}")
    if args.text:
        print("--- text ---")
        print(strip_tags(decode_page(out.read_bytes()), args.max_chars))
    return 0


if __name__ == "__main__":
    sys.exit(main())
