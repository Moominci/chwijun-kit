"""Tests for scripts/privacy_scan.py. Every value here is fake."""
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import privacy_scan as ps  # noqa: E402


def rules(text, forbidden=None, skip_omc=False):
    return [(r, m) for _, r, m in ps.scan_text(text, forbidden, skip_omc)]


def rule_names(text, **kw):
    return {r for r, _ in rules(text, **kw)}


class Phone(unittest.TestCase):
    def test_detects_mobile_numbers(self):
        for v in ("010-1111-2222", "01022223333", "011-222-3333", "019-1234-5679"):
            self.assertIn("phone", rule_names(f"call {v} now"), v)

    def test_placeholder_allowed(self):
        self.assertNotIn("phone", rule_names("phone: 010-0000-0000"))
        self.assertNotIn("phone", rule_names("phone: 010-1234-5678"))

    def test_not_inside_longer_digit_runs(self):
        self.assertNotIn("phone", rule_names("id 9010111122223"))
        self.assertNotIn("phone", rule_names("2026-01-02"))


class Rrn(unittest.TestCase):
    def test_detects(self):
        self.assertIn("rrn", rule_names("900101-1234567"))
        self.assertIn("rrn", rule_names("000101-4234567"))

    def test_other_shapes_ignored(self):
        self.assertNotIn("rrn", rule_names("900101-5234567"))  # 5 is not a valid gender digit
        self.assertNotIn("rrn", rule_names("12900101-1234567"))


class HomePath(unittest.TestCase):
    def test_posix_and_wsl(self):
        self.assertIn("home-path", rule_names("/home/alice/x"))
        self.assertIn("home-path", rule_names("/Users/bob/x"))
        self.assertIn("home-path", rule_names("/mnt/c/Users/carol/Desktop"))

    def test_non_ascii_user(self):
        self.assertIn("home-path", rule_names("/home/홍길동/문서"))
        self.assertIn("home-path", rule_names("/mnt/c/Users/홍길동/Desktop"))

    def test_windows_both_slash_styles(self):
        self.assertIn("home-path", rule_names(r"C:\Users\홍길동\Desktop"))
        self.assertIn("home-path", rule_names("C:/Users/dave/Desktop"))
        self.assertIn("home-path", rule_names(r"D:\\Users\\erin\\x"))

    def test_placeholders_allowed(self):
        for v in ("/home/user/x", "/home/u", "/Users/you/x", "/home/<name>/x", r"C:\Users\username\x"):
            self.assertNotIn("home-path", rule_names(v), v)

    def test_wide_placeholder_not_overbroad(self):
        self.assertIn("home-path", rule_names("/home/userx/x"))


class Email(unittest.TestCase):
    def test_allowed_exact(self):
        for v in ("recruit@example.com", "a@example.org", "1+x@users.noreply.github.com",
                  "recruit@company.com", "x@evil.io", "x@careers-example.net"):
            self.assertNotIn("email", rule_names(v), v)

    def test_no_longer_blanket_allowed(self):
        for v in ("someone@company.com", "noreply@acme.kr", "no-reply@acme.kr", "me@gmail.com"):
            self.assertIn("email", rule_names(v), v)


class OmcAndUuid(unittest.TestCase):
    def test_omc_path(self):
        self.assertIn("omc-path", rule_names("see .omc/state"))

    def test_gitignore_skips_omc_only(self):
        self.assertNotIn("omc-path", rule_names(".omc/", skip_omc=True))
        self.assertIn("phone", rule_names("010-1111-2222", skip_omc=True))

    def test_uuid(self):
        self.assertIn("uuid", rule_names("123e4567-e89b-12d3-a456-426614174000"))


class Files(unittest.TestCase):
    def test_suffixes_cover_web_and_script_files(self):
        for ext in (".html", ".htm", ".js", ".cjs", ".mjs", ".svg", ".xml", ".ts", ".tsx",
                    ".json", ".csv", ".txt", ".md", ".py", ".toml", ".yml", ".yaml"):
            self.assertIn(ext, ps.TEXT_SUFFIXES, ext)

    def test_scan_paths_reads_html_and_gitignore(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "a.html").write_text("<p>010-1111-2222</p>", encoding="utf-8")
            (d / ".gitignore").write_text(".omc/\n/home/alice/x\n", encoding="utf-8")
            hits = ps.scan_paths([d])
            self.assertTrue(any("a.html:1: phone" in h for h in hits), hits)
            self.assertTrue(any(".gitignore:2: home-path" in h for h in hits), hits)
            self.assertFalse(any(".gitignore:1" in h for h in hits), hits)

    def test_forbidden_pattern(self):
        import re
        self.assertIn("forbidden", rule_names("hello zzfake", forbidden=re.compile("zzfake")))


if __name__ == "__main__":
    unittest.main()
