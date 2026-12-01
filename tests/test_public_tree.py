"""The public tree carries no Saramin/Jumpit CLI and no private overlay.

The public chwijun-kit dropped the Saramin and Jumpit portal CLIs (사람인 기업회원
약관 제23조 ③). A private build may lay them over this tree from overlay/ and pin
them in upstream.lock; both are git-ignored. This test fails if any of that is
present in the working tree, or if a shipped file still names their bundles.
"""
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FORBIDDEN_PATHS = ("src/cli/saramin", "src/cli/jumpit", "overlay", "upstream.lock")
FORBIDDEN_NAMES = ("saramin.mjs", "jumpit.mjs")
SKIP_DIRS = {"node_modules", "__pycache__", ".omc"}


class PublicTree(unittest.TestCase):
    def test_private_paths_are_absent(self):
        present = [p for p in FORBIDDEN_PATHS if (ROOT / p).exists() or (ROOT / p).is_symlink()]
        self.assertEqual(present, [], "private paths in the public tree")

    def test_no_file_references_the_dropped_bundles(self):
        hits = []
        for top in ("src", "plugin"):
            for path in sorted((ROOT / top).rglob("*")):
                if not path.is_file() or SKIP_DIRS & set(path.relative_to(ROOT).parts):
                    continue
                text = path.read_bytes().decode("utf-8", "replace")
                hits += [f"{path.relative_to(ROOT)}: {name}" for name in FORBIDDEN_NAMES if name in text]
        self.assertEqual(hits, [], "files referencing dropped portal bundles")

    def test_private_paths_are_git_ignored(self):
        ignored = (ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
        self.assertIn("overlay/", ignored)
        self.assertIn("upstream.lock", ignored)


if __name__ == "__main__":
    unittest.main()
