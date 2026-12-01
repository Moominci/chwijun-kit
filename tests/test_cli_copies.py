"""The portal CLIs share net.ts and the 429 mock server by copy, not by import.

Each src/cli/<portal>/ is bundled on its own, so the shared code is copied into
all three. A fix made in one copy only must fail here, also on machines
without bun.
"""
import unittest
from pathlib import Path

CLI = Path(__file__).resolve().parents[1] / "src" / "cli"


class SharedCopies(unittest.TestCase):
    def test_copies_are_byte_identical(self):
        for rel in ("src/net.ts", "tests/mock-429.ts", "tests/mock-big.ts"):
            copies = {p.name: (p / rel).read_bytes() for p in sorted(CLI.iterdir()) if (p / "package.json").is_file()}
            with self.subTest(file=rel):
                self.assertEqual(sorted(copies), ["freehire", "jobkorea", "work24"])
                self.assertEqual(len(set(copies.values())), 1, f"{rel} differs between {sorted(copies)}")


if __name__ == "__main__":
    unittest.main()
