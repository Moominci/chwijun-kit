"""build.py: the zip is deterministic and marketplace.json is pointed at it."""
import hashlib
import json
import os
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import build  # noqa: E402


def make_target(tmp: Path) -> Path:
    target = tmp / "pkg"
    (target / ".claude-plugin").mkdir(parents=True)
    (target / ".claude-plugin" / "plugin.json").write_text(json.dumps({"version": "9.8.7"}), encoding="utf-8")
    (target / "b.txt").write_text("b", encoding="utf-8")
    (target / "a").mkdir()
    (target / "a" / "c.txt").write_text("c", encoding="utf-8")
    return target


class BuildZip(unittest.TestCase):
    def test_same_files_give_same_zip_despite_mtimes(self):
        with tempfile.TemporaryDirectory() as t, mock.patch.object(build, "DIST", Path(t)):
            target = make_target(Path(t))
            first = build.make_zip(target)
            h1 = hashlib.sha256(first.read_bytes()).hexdigest()
            later = time.time() + 3600
            for p in target.rglob("*"):
                os.utime(p, (later, later))
            h2 = hashlib.sha256(build.make_zip(target).read_bytes()).hexdigest()
            self.assertEqual(h1, h2)
            with zipfile.ZipFile(first) as z:
                names = z.namelist()
                self.assertEqual(names, sorted(names))
                self.assertTrue(all(i.date_time == build.ZIP_DATE for i in z.infolist()))

    def test_windows_and_posix_python_give_the_same_zip(self):
        # ZipInfo sets create_system from sys.platform (0 on Windows, 3 elsewhere);
        # the repo lives on a Windows drive, so either Python may build the release.
        hashes = []
        with tempfile.TemporaryDirectory() as t, mock.patch.object(build, "DIST", Path(t)):
            target = make_target(Path(t))
            for platform in ("win32", "linux"):
                with mock.patch.object(zipfile.sys, "platform", platform):
                    zpath = build.make_zip(target)
                hashes.append(hashlib.sha256(zpath.read_bytes()).hexdigest())
                with zipfile.ZipFile(zpath) as z:
                    self.assertEqual({(i.create_system, i.external_attr) for i in z.infolist()}, {(3, 0o644 << 16)})
        self.assertEqual(hashes[0], hashes[1])

    def test_privacy_scan_covers_the_published_source_tree(self):
        sources = {p.relative_to(ROOT).as_posix() for p in build.published_sources()}
        self.assertIn("build.py", sources)
        self.assertIn("tests/test_build_zip.py", sources)
        self.assertNotIn(".forbidden.local", sources)  # git-ignored, never published
        self.assertFalse([s for s in sources if s.startswith(("dist/", "build/"))])

    def test_marketplace_gets_release_url_and_zip_sha256(self):
        with tempfile.TemporaryDirectory() as t, mock.patch.object(build, "DIST", Path(t)):
            zpath = build.make_zip(make_target(Path(t)))
            mp = Path(t) / "marketplace.json"
            mp.write_text(json.dumps({"plugins": [{"name": "chwijun-kit", "version": "0.0.1",
                                                   "source": {"source": "archive", "url": "x", "sha256": "0"}}]}),
                          encoding="utf-8")
            url, sha = build.update_marketplace(zpath, "9.8.7", mp)
            entry = json.loads(mp.read_text(encoding="utf-8"))["plugins"][0]
            self.assertEqual(url, "https://github.com/Moominci/chwijun-kit/releases/download/v9.8.7/chwijun-kit-9.8.7.zip")
            self.assertEqual(entry["source"], {"source": "archive", "url": url, "sha256": sha})
            self.assertEqual(entry["version"], "9.8.7")
            self.assertEqual(sha, hashlib.sha256(zpath.read_bytes()).hexdigest())


if __name__ == "__main__":
    unittest.main()
