#!/usr/bin/env python3
"""Run the plugin's tests.

tests/upstream/ are the original repo's tests for the shared Python tools. They
expect the layout <root>/tools/*.py and <root>/tests/, so this script builds that
layout in a temp dir from src/tools/ and runs them there, then runs the plugin's
own tests (test_guard.py and the rest listed below), then `bun test` in each
src/cli/<portal>/ when bun is installed (a missing bun prints SKIPPED).
"""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent


def main() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        mirror = Path(tmp)
        shutil.copytree(ROOT / "src" / "tools", mirror / "tools")
        shutil.copytree(HERE / "upstream", mirror / "tests")
        a = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "tests"], cwd=mirror).returncode
    b = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider",
                        str(HERE / "test_guard.py"), str(HERE / "test_plugin_tools.py"),
                        str(HERE / "test_posting_guard_plugin.py"),
                        str(HERE / "test_privacy_scan.py"),
                        str(HERE / "test_plugin_checks.py"),
                        str(HERE / "test_build_portals.py"),
                        str(HERE / "test_build_zip.py"),
                        str(HERE / "test_terms_blocked.py"),
                        str(HERE / "test_public_tree.py"),
                        str(HERE / "test_cli_copies.py")]).returncode
    path = os.environ.get("PATH", "")
    local_bun = Path.home() / ".local" / "bun-npm" / "node_modules" / ".bin"
    if local_bun.is_dir():
        path = f"{local_bun}{os.pathsep}{path}"
    bun = shutil.which("bun", path=path)
    c = 0
    for portal in sorted(p for p in (ROOT / "src" / "cli").iterdir() if (p / "package.json").is_file()):
        if not bun:
            print(f"SKIPPED: bun test in src/cli/{portal.name} (bun is not on PATH; the TypeScript tests did not run)")
            continue
        print(f"+ bun test  (src/cli/{portal.name})", flush=True)
        c = subprocess.run([bun, "test"], cwd=portal, env={**os.environ, "PATH": path}).returncode or c
    return a or b or c


if __name__ == "__main__":
    sys.exit(main())
