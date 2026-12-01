#!/usr/bin/env python3
"""Decide whether fetch_page.py may request a URL, from the site's robots.txt.

fetch_page.py identifies itself honestly (USER_AGENT below, never a browser
string) and runs this gate before every request, redirect targets included.
A site that says no, or whose policy cannot be read, is not fetched.

Rules implemented (RFC 9309), deliberately on the cautious side:
  * longest-match wins; on equal specificity Disallow wins
  * a Disallow for "*", "Claude-User" or "chwijun-kit" blocks the fetch
  * blank lines inside a record do not end it (Python's robotparser drops
    rules in that case, which fails open - see tests)
  * one leading UTF-8 byte-order mark is skipped (left in, it hides a first
    "User-agent" line and drops that whole group, which fails open)
  * 404 means no published policy, which is permission
  * robots.txt is read once, with the honest USER_AGENT. Any other failure
    to read it (401/403/429, 5xx, a firewall page, a transport error) leaves
    permission unconfirmed, and the URL is treated as not allowed - including
    a User-agent, Allow or Disallow line holding U+FFFD, i.e. a byte that is
    not valid UTF-8. There is no second attempt with another User-Agent.
  * robots.txt is never requested from a host that resolves to a loopback,
    private, link-local, reserved or multicast address (vetted_ip), redirect
    hops included; curl is pinned to the vetted IP. Refused = unreadable.

Usage:  python3 robots_check.py <url>
Exit 0 = the fetch may proceed. Exit 1 = not allowed (disallowed, or the policy
could not be read); do not fetch the page by any other means.
"""

import ipaddress, json, os, re, socket, subprocess, sys, unicodedata
from pathlib import Path
from urllib.parse import urlsplit, unquote

AGENT_TOKEN = 'chwijun-kit'
PROJECT_URL = 'https://github.com/Moominci/chwijun-kit'


def _version():
    """The plugin version from .claude-plugin/plugin.json, found by walking up
    from this file (built plugin: skills/<skill>/scripts/; source tree:
    src/tools/ next to plugin/). "unknown" when it cannot be read."""
    here = Path(__file__).resolve().parent
    for base in (here, *tuple(here.parents)[:4]):
        for manifest in (base / '.claude-plugin' / 'plugin.json',
                         base / 'plugin' / '.claude-plugin' / 'plugin.json'):
            try:
                data = json.loads(manifest.read_text(encoding='utf-8'))
            except (OSError, ValueError):
                continue
            if not isinstance(data, dict) or data.get('name') != AGENT_TOKEN:
                continue
            version = data.get('version')
            if isinstance(version, str) and re.fullmatch(r'[0-9A-Za-z.+-]{1,32}', version):
                return version
    return 'unknown'


# The only User-Agent this plugin's Python tools send. It names the tool and
# where to read about it; there is no browser string to fall back to.
USER_AGENT = f'{AGENT_TOKEN}/{_version()} (+{PROJECT_URL})'

def url_host(url):
    """The host of `url` the way curl and browsers read it, or None when it
    cannot be read safely.

    Python keeps full-width letters and dots (ｓａｒａｍｉｎ．co．kr, 。) as
    they are, while curl (libidn2) and WHATWG URL parsers turn them into
    saramin.co.kr; so the host is NFKC-normalised, ideographic dots become
    '.', and a trailing dot goes. A netloc holding '\\' or '%' is refused:
    browsers read `https://a.kr\\@b.com/` as host a.kr where Python reads
    b.com, and curl decodes %-escapes in a host name. A host still non-ASCII
    after that (an IDN such as 채용.회사.kr, straße.test) is refused too:
    Python's IDNA 2003 and curl's IDNA 2008 spell some of them differently
    (ß, ς), so the name checked and pinned would not be the one curl opens.
    """
    try:
        parts = urlsplit(url)
        host = parts.hostname
    except ValueError:
        return None
    if not host or '\\' in parts.netloc or '%' in parts.netloc:
        return None
    host = re.sub('[\u3002\uff61\uff0e]', '.', unicodedata.normalize('NFKC', host)).rstrip('.').lower()
    return host if re.fullmatch(r'[a-z0-9_-]+(\.[a-z0-9_-]+)*', host) else None


def vetted_ip(url):
    """(host, port, ip) for an http(s) URL whose host resolves only to public
    addresses; ValueError otherwise (SSRF guard). Every address getaddrinfo
    returns is checked, and the caller pins `ip` for curl with --resolve so a
    second DNS answer (rebinding) cannot point the request elsewhere.

    CHWIJUN_ALLOW_LOOPBACK_FOR_TESTS=1 is for the test suite only: it admits
    loopback (127.0.0.0/8, ::1) so tests can use local servers. Private,
    link-local and the other ranges stay refused even then.
    """
    parts = urlsplit(url)
    if parts.scheme.lower() not in ('http', 'https'):
        raise ValueError('only http(s) URLs are fetched, got scheme %r' % parts.scheme)
    if ':' in (parts.hostname or ''):
        raise ValueError('IPv6 주소를 직접 쓴 URL([::1] 형태)은 열지 않습니다(SSRF 방지). 채용 페이지 주소는 도메인 이름을 씁니다')
    host = url_host(url)
    if host is None:
        raise ValueError('호스트를 확인할 수 없는 주소라 열지 않습니다(한글 도메인 같은 ASCII가 아닌 문자, '
                         '%-인코딩, 역슬래시 등). 사용자에게 브라우저에서 열어 본문을 붙여 넣어 달라고 요청하세요')
    port = parts.port or (443 if parts.scheme.lower() == 'https' else 80)
    loopback_ok = os.environ.get('CHWIJUN_ALLOW_LOOPBACK_FOR_TESTS') == '1'  # test-only
    ips = [ipaddress.ip_address(info[4][0].split('%')[0])
           for info in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)]
    for ip in ips:
        if not (loopback_ok and ip.is_loopback) and (not ip.is_global or ip.is_multicast):
            raise ValueError(f'내부·예약 주소로 연결되는 호스트라 열지 않습니다(SSRF 방지): {host} -> {ip}')
    # IPv4 first: curl gets one pinned address, and a broken IPv6 route would leave no fallback.
    return host, port, next((str(ip) for ip in ips if ip.version == 4), str(ips[0]))


# shortcut: with HTTPS_PROXY/http_proxy set the proxy resolves the host itself, so the --resolve
# pin (and its rebinding guard) does not apply; add --noproxy only if proxy users can be dropped.
def resolve_arg(host, port, ip):
    """curl --resolve value pinning host:port to the vetted ip."""
    return f'{host}:{port}:' + (f'[{ip}]' if ':' in ip else ip)


def _fetch(url, ua):
    """curl, not urllib: some hosts (jobup.ch) hang urllib indefinitely while
    answering curl in under a second, and --max-time is a hard ceiling.

    Redirects are followed here, not by curl -L, so every hop gets the same
    host check and IP pin (vetted_ip) before it is requested."""
    # "--" terminates option parsing, so a URL beginning with a dash can never
    # be read by curl as an option. gate() rebuilds the target as
    # scheme://host/robots.txt before calling here, so this is hardening for
    # direct callers rather than a hole in the gate path itself.
    for _ in range(6):  # the first request and up to 5 redirects
        pin = resolve_arg(*vetted_ip(url))
        r = subprocess.run(
            ['curl', '-sS', '--max-redirs', '0', '--max-time', '12', '--resolve', pin, '-A', ua,
             '-H', 'Accept: text/plain,*/*', '-w', '\n%{redirect_url}\n%{http_code}', '--', url],
            # robots.txt is UTF-8 (RFC 9309). Unpinned, Turkish Windows decoded it as
            # cp1254, where bytes like 0x81 are undefined: the pipe reader thread died,
            # stdout came back None, and tr.indeed.com read as UNCONFIRMED.
            capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=20)
        if r.returncode != 0:
            raise RuntimeError('curl exit %d' % r.returncode)
        rest, _, code = r.stdout.rpartition('\n')
        body, _, location = rest.rpartition('\n')
        code = int(code or 0)
        if code in (301, 302, 303, 307, 308) and location:
            url = location
            continue
        return body, code
    raise RuntimeError('more than 5 redirects')


def is_robots_body(text):
    """Does this actually look like a robots.txt?

    A misconfigured host can answer /robots.txt with 200 and an HTML error page.
    That body parses to zero rules, and zero rules read as "allowed" - so a
    soft-200 granted permission that was never given. An empty or whitespace-only
    body IS a valid allow-all under RFC 9309 and stays allowed; a non-empty body
    with no recognised directive is treated as unreadable.
    """
    text = text.removeprefix('\ufeff')          # byte-order mark, see _groups
    if not text.strip():
        return True
    for raw in text.splitlines():
        line = raw.split('#', 1)[0].strip().lower()
        if ':' in line and line.split(':', 1)[0].strip() in (
            'user-agent', 'allow', 'disallow', 'sitemap', 'crawl-delay', 'host',
        ):
            return True
    return False

def has_undecodable_rule(text):
    """Does a User-agent, Allow or Disallow line hold U+FFFD?

    U+FFFD stands in for a byte that did not decode as UTF-8. A non-conformant
    robots.txt saved in a legacy code page (cp1254, ISO-8859-9) with raw
    non-ASCII bytes in a rule yields a pattern that can never match: the rule
    was silently skipped and the path read as allowed. Such a body is
    unreadable, not permissive. The field is named with U+FFFD removed, so a
    stray byte before "Disallow" cannot hide the line. U+FFFD in a comment or
    in any other field (Sitemap, Crawl-delay, ...) decides nothing and is
    ignored.
    """
    for raw in text.removeprefix('\ufeff').splitlines():
        line = raw.split('#', 1)[0]
        if '\ufffd' in line and ':' in line:
            field = line.split(':', 1)[0].replace('\ufffd', '').strip().lower()
            if field in ('user-agent', 'allow', 'disallow'):
                return True
    return False

def _groups(text):
    """user-agent -> [(is_allow, pattern)], tolerating blank lines inside a record.

    One leading U+FEFF is skipped, as Google's reference parser does. A file
    saved with a UTF-8 byte-order mark otherwise hid its first field: a leading
    "User-agent: *" went unseen, every rule in its group was dropped for want
    of an agent, and "Disallow: /" read as allow-all.
    """
    out, agents, expect = {}, [], True
    for raw in text.removeprefix('\ufeff').splitlines():
        line = raw.split('#', 1)[0].strip()
        if not line or ':' not in line:
            continue
        field, _, value = line.partition(':')
        field, value = field.strip().lower(), value.strip()
        if field == 'user-agent':
            if not expect:
                agents, expect = [], True
            agents.append(value.lower())
            out.setdefault(value.lower(), [])
        elif field in ('allow', 'disallow') and agents:
            expect = False
            for a in agents:
                out[a].append((field == 'allow', value))
    return out

def _match(pattern, path):
    """RFC 9309 wildcard match; returns match length or -1.

    The pattern is percent-decoded to match the already-decoded path. Without
    this, "Disallow: /foo%20bar" never matched "/foo bar" and the rule was
    silently skipped - a fail-open on any site that encodes its own rules.
    Under RFC 9309 section 2.2.2, '$' anchors the end of the URL only when
    at the end of the pattern; mid-pattern '$' is matched literally.
    """
    if pattern == '':
        return -1
    pattern = unquote(pattern)
    end_anchor = pattern.endswith('$')
    pat = pattern[:-1] if end_anchor else pattern
    rx = '^' + ''.join('.*' if c == '*' else re.escape(c) for c in pat) + ('$' if end_anchor else '')
    return len(pattern) if re.match(rx, path) else -1

def allowed(text, agent, path):
    g = _groups(text)
    rules = g.get(agent.lower()) or g.get('*') or []
    best_len, best_allow = -1, True
    for is_allow, pat in rules:
        n = _match(pat, path)
        if n > best_len or (n == best_len and n >= 0 and not is_allow):
            best_len, best_allow = n, is_allow      # ties -> Disallow wins (cautious)
    return True if best_len < 0 else best_allow

def gate(url):
    parts = urlsplit(url)
    path = unquote(parts.path) or '/'
    if parts.query:
        path += '?' + unquote(parts.query)
    robots = f'{parts.scheme}://{parts.netloc}/robots.txt'
    body, last = None, 'no attempt'
    try:
        text, code = _fetch(robots, USER_AGENT)
    except Exception as e:
        text, code, last = '', 0, type(e).__name__
    if code == 404:
        return 0, 'ALLOWED - no robots.txt published'
    if code == 200:
        if not is_robots_body(text):
            last = 'HTTP 200 but the body is not a robots.txt'
        elif has_undecodable_rule(text):
            last = 'HTTP 200 but a User-agent/Allow/Disallow line is not valid UTF-8'
        else:
            body = text
    elif code:
        last = 'HTTP %d' % code
    if body is None:
        return 1, ('UNCONFIRMED (%s) - robots.txt could not be read with the honest '
                   'User-Agent, so this URL is treated as not allowed' % last)
    for a in (AGENT_TOKEN, 'Claude-User', '*'):
        if not allowed(body, a, path):
            return 1, f'DISALLOWED for {a} - robots.txt does not permit this path'
    return 0, 'ALLOWED - robots.txt permits this path'

def _force_utf8_output() -> None:
    """Write UTF-8 whatever the host's default encoding is.

    A piped stdout on Windows defaults to the ANSI code page (cp1252 on most
    Western installs), so printing messages or paths outside it raised
    UnicodeEncodeError before the workflow saw any output.
    """
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)  # absent on a StringIO under test
        if reconfigure:
            reconfigure(encoding="utf-8")


if __name__ == '__main__':
    _force_utf8_output()
    if len(sys.argv) != 2:
        print('usage: python3 robots_check.py <url>', file=sys.stderr)
        sys.exit(2)
    rc, msg = gate(sys.argv[1])
    print(msg)
    sys.exit(rc)
