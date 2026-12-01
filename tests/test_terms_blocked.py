"""The terms-blocked host list: two hard-coded copies, read the way curl reads hosts.

fetch_page.py and plugin/hooks/guard.py each keep DEFAULT_TERMS_BLOCKED (the hook
imports nothing, so it cannot share a module); these tests keep the copies equal
and the two host readers (robots_check.url_host, guard.url_host) in agreement.
"""
import importlib.util
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FETCH_PAGE = ROOT / "src" / "tools" / "fetch_page.py"
GUARD = ROOT / "plugin" / "hooks" / "guard.py"

sys.path.insert(0, str(ROOT / "src" / "tools"))


def load(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# security_final.md F1: spellings curl (libidn2) and WHATWG URL parsers turn into
# a blocked host, while Python's urlsplit kept them apart.
BYPASSES = {
    "https://www\uff0esaramin\uff0eco\uff0ekr/x": "www.saramin.co.kr",   # full-width dot
    "https://www\u3002saramin\u3002co\u3002kr/x": "www.saramin.co.kr",   # ideographic full stop
    "https://www\uff61saramin\uff61co\uff61kr/x": "www.saramin.co.kr",   # half-width ideographic stop
    "https://\uff53\uff41\uff52\uff41\uff4d\uff49\uff4e.co.kr/": "saramin.co.kr",  # full-width letters
    "https://WWW.SARAMIN.CO.KR./x": "www.saramin.co.kr",                      # upper case, trailing dot
}
UNREADABLE = (
    "https://%73aramin.co.kr/",                 # %-encoded host
    "https://saramin.co.kr%2f@example.com/",
    "https://saramin.co.kr\\@example.com/",     # WHATWG host saramin.co.kr, Python host example.com
    "https://a..b/",
    "https://[::1]/",
    "https://sara\u00admin.co.kr/",           # soft hyphen: non-ASCII after NFKC
    # IDNs are not read: Python's IDNA 2003 and curl's IDNA 2008 spell ß and ς differently.
    "http://stra\u00dfe.test/",
    "http://\u03c2.test/",
    "https://\ucc44\uc6a9.\ud68c\uc0ac.kr/",
)


class DefaultsMatch(unittest.TestCase):
    def test_fetch_page_and_guard_lists_are_equal(self):
        fp, guard = load(FETCH_PAGE, "fetch_page_t"), load(GUARD, "guard_t")
        self.assertEqual(fp.DEFAULT_TERMS_BLOCKED, guard.DEFAULT_TERMS_BLOCKED)
        self.assertIn("saramin.co.kr", fp.DEFAULT_TERMS_BLOCKED)
        self.assertIn("linkedin.com", fp.DEFAULT_TERMS_BLOCKED)
        for host in fp.DEFAULT_TERMS_BLOCKED:
            self.assertRegex(host, r"^[a-z0-9-]+(\.[a-z0-9-]+)+$")

    def test_the_json_list_is_gone(self):
        self.assertFalse((ROOT / "src" / "tools" / "terms_blocked.json").exists())


class HostReading(unittest.TestCase):
    def setUp(self):
        import robots_check
        self.readers = {"robots_check": robots_check.url_host, "guard": load(GUARD, "guard_h").url_host}

    def test_bypass_spellings_read_as_the_blocked_host(self):
        for url, host in BYPASSES.items():
            for name, read in self.readers.items():
                with self.subTest(url=url, reader=name):
                    self.assertEqual(read(url), host)

    def test_unreadable_hosts_are_none(self):
        for url in UNREADABLE:
            for name, read in self.readers.items():
                with self.subTest(url=url, reader=name):
                    self.assertIsNone(read(url))

    def test_underscore_hosts_are_readable(self):
        for name, read in self.readers.items():
            with self.subTest(reader=name):
                self.assertEqual(read("http://my_service:8080/health"), "my_service")

    def test_bypasses_are_blocked_by_fetch_page(self):
        fp = load(FETCH_PAGE, "fetch_page_b")
        for url in BYPASSES:
            with self.subTest(url=url):
                self.assertEqual(fp.blocked_by_terms(url), "saramin.co.kr")


class HonestUserAgent(unittest.TestCase):
    def test_user_agent_carries_the_plugin_version(self):
        import robots_check
        version = json.loads((ROOT / "plugin" / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))["version"]
        self.assertEqual(robots_check.USER_AGENT,
                         f"chwijun-kit/{version} (+https://github.com/Moominci/chwijun-kit)")

    def test_no_browser_user_agent_in_the_python_tools(self):
        for path in sorted((ROOT / "src" / "tools").glob("*.py")) + [GUARD]:
            with self.subTest(file=path.name):
                text = path.read_text(encoding="utf-8")
                self.assertNotIn("Mozilla/5.0", text)
                self.assertNotIn("Chrome/1", text)


if __name__ == "__main__":
    unittest.main()
