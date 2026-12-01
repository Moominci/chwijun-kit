"""build.py: portal CLIs are discovered from src/cli/ and kept in step with
the scrape portal docs and shared/references/portal-hosts.md."""
import sys
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build  # noqa: E402


class BuildPortals(unittest.TestCase):
    def test_portals_are_the_cli_folders(self):
        expected = sorted(p.name for p in (ROOT / "src" / "cli").iterdir() if (p / "package.json").is_file())
        self.assertEqual(build.PORTALS, expected)
        self.assertTrue(expected)

    def test_public_build_has_no_saramin_or_jumpit(self):
        for name in ("saramin", "jumpit"):
            self.assertNotIn(name, build.PORTALS)
            self.assertFalse((build.PORTAL_DOCS / f"{name}.md").exists())
            self.assertNotIn(f"`{name}`", build.PORTAL_HOSTS.read_text(encoding="utf-8"))

    def test_real_repo_is_in_step(self):
        build.check_portals()  # sys.exit on a mismatch

    def test_cli_without_doc_fails(self):
        with mock.patch.object(build, "PORTALS", build.PORTALS + ["newportal"]):
            with self.assertRaises(SystemExit) as cm:
                build.check_portals()
        self.assertIn("newportal", str(cm.exception))

    def test_host_table_row_without_cli_fails(self):
        table = build.PORTAL_HOSTS.read_text(encoding="utf-8") + "| `ghost` | `ghost.example` | 없음 |\n"
        with mock.patch.object(build.Path, "read_text", return_value=table):
            with self.assertRaises(SystemExit) as cm:
                build.check_portals()
        self.assertIn("ghost", str(cm.exception))


if __name__ == "__main__":
    unittest.main()
