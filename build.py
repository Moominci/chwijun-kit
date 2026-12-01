#!/usr/bin/env python3
"""Build the chwijun-kit plugin folder and zip.

    python3 build.py            # bundle CLIs, assemble dist/chwijun-kit/, zip it
    python3 build.py --no-cli   # reuse the bundles already in build/cli/

Source layout:
  plugin/      hand-written plugin files (manifest, skills, agents, hooks, docs)
  src/tools/   shared Python tools, copied into every skill listed in SCRIPT_SKILLS
  src/cli/     portal CLI sources (TypeScript), bundled with bun into one .mjs each;
               every folder there with a package.json is a portal (no list to edit)

The bundles run on plain Node (no install step for the user). Building them needs
bun on PATH; the user only needs node and python3.
"""

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "scripts"))
import plugin_checks  # noqa: E402
import privacy_scan  # noqa: E402

HERE = Path(__file__).resolve().parent
PLUGIN_SRC = HERE / "plugin"
TOOLS_SRC = HERE / "src" / "tools"
CLI_SRC = HERE / "src" / "cli"
BUILD = HERE / "build"
DIST = HERE / "dist"
NAME = "chwijun-kit"
ZIP_DATE = (2020, 1, 1, 0, 0, 0)  # fixed so identical builds give identical zips
MARKETPLACE = HERE / ".claude-plugin" / "marketplace.json"
RELEASE_URL = "https://github.com/Moominci/chwijun-kit/releases/download/v{version}/{name}-{version}.zip"

# Portal CLIs are discovered, not listed: each src/cli/<portal>/ with a
# package.json is bundled to <portal>.mjs. Host routing for `detail` lives in
# shared/references/portal-hosts.md; check_portals() keeps the three in step.
PORTALS = sorted(p.name for p in CLI_SRC.iterdir() if (p / "package.json").is_file()) if CLI_SRC.is_dir() else []
PORTAL_HOSTS = HERE / "shared" / "references" / "portal-hosts.md"
PORTAL_DOCS = PLUGIN_SRC / "skills" / "scrape" / "references" / "portals"
# Skills that run the shared Python tools get their own copy under scripts/,
# because ${CLAUDE_SKILL_DIR} only reaches a skill's own folder.
SCRIPT_SKILLS = ["setup", "scrape", "rank", "apply", "outcome", "interview", "upskill"]
SHARED_REFS = HERE / "shared" / "references"
SKIP_NAMES = {"__pycache__", ".DS_Store", ".omc"}  # .omc: local agent-tool state, never ship

# Personal strings live in the git-ignored .forbidden.local (see scripts/privacy_scan.py);
# the general checks (e-mail, home paths, .omc paths, UUIDs) always run.


def run(cmd, cwd=None):
    print("+", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True, stdin=subprocess.DEVNULL)


def check_portals() -> None:
    """Every CLI needs a scrape portal doc; every CLI named in the host table
    needs a CLI source. A portal added in one place only fails the build."""
    table = PORTAL_HOSTS.read_text(encoding="utf-8")
    routed = set(re.findall(r"^\|\s*`([a-z0-9-]+)`\s*\|", table, re.M))
    docs = {p.stem for p in PORTAL_DOCS.glob("*.md")}
    problems = [f"src/cli/{p}/ has no scrape doc {PORTAL_DOCS.relative_to(HERE)}/{p}.md"
                for p in PORTALS if p not in docs]
    problems += [f"{PORTAL_DOCS.relative_to(HERE)}/{d}.md has no CLI source src/cli/{d}/"
                 for d in sorted(docs - set(PORTALS))]
    problems += [f"{PORTAL_HOSTS.relative_to(HERE)} routes to `{r}` but src/cli/{r}/ is missing"
                 for r in sorted(routed - set(PORTALS))]
    if problems:
        sys.exit("portal set out of step:\n" + "\n".join(problems))


def bundle_clis() -> None:
    bun = shutil.which("bun")
    if not bun:
        sys.exit("bun is not on PATH; install it or run with --no-cli")
    out = BUILD / "cli"
    out.mkdir(parents=True, exist_ok=True)
    for portal in PORTALS:
        src = CLI_SRC / portal
        work = BUILD / "cli-work" / portal
        if work.exists():
            shutil.rmtree(work)
        shutil.copytree(src, work, ignore=shutil.ignore_patterns(*SKIP_NAMES))
        manifest = json.loads((work / "package.json").read_text(encoding="utf-8"))
        if "trustedDependencies" in manifest:
            sys.exit(f"{portal}: trustedDependencies is not allowed")
        run([bun, "install", "--ignore-scripts", "--production"], cwd=work)
        run([bun, "build", "src/cli.ts", "--target=node", "--minify-whitespace",
             "--outfile", str(out / f"{portal}.mjs")], cwd=work)


def copy_tree(src: Path, dst: Path) -> None:
    shutil.copytree(src, dst, ignore=shutil.ignore_patterns(*SKIP_NAMES), dirs_exist_ok=True)


def assemble() -> Path:
    target = DIST / NAME
    if target.exists():
        shutil.rmtree(target)
    copy_tree(PLUGIN_SRC, target)
    for skill in SCRIPT_SKILLS:
        sdir = target / "skills" / skill
        if not sdir.is_dir():
            sys.exit(f"missing skill folder: {sdir}")
        scripts = sdir / "scripts"
        scripts.mkdir(exist_ok=True)
        for tool in sorted(TOOLS_SRC.glob("*.py")):
            shutil.copy2(tool, scripts / tool.name)
        refs = sdir / "references"
        refs.mkdir(exist_ok=True)
        for ref in sorted(SHARED_REFS.glob("*.md")):
            if (PLUGIN_SRC / "skills" / skill / "references" / ref.name).exists():
                sys.exit(f"{skill}/references/{ref.name} shadows a shared reference")
            shutil.copy2(ref, refs / ref.name)
    # Every skill gets its own copy of the portal bundles, so no skill reaches
    # into a sibling folder (${CLAUDE_SKILL_DIR}/../...), which a surface that
    # copies one skill at a time would break.
    for skill in SCRIPT_SKILLS:
        portals = target / "skills" / skill / "scripts" / "portals"
        portals.mkdir(parents=True, exist_ok=True)
        for portal in PORTALS:
            bundle = BUILD / "cli" / f"{portal}.mjs"
            if not bundle.exists():
                sys.exit(f"missing bundle {bundle}; run without --no-cli")
            text = bundle.read_text(encoding="utf-8")
            # The CLIs print their bun-era usage line; show how this plugin runs them.
            text = text.replace("bun run src/cli.ts", f"node {portal}.mjs")
            (portals / bundle.name).write_text(text, encoding="utf-8")
    return target


def published_sources() -> list:
    """The source files a push would publish: tracked plus untracked-but-not-ignored.
    Exits when git cannot list them, so the source tree is never left unscanned."""
    r = subprocess.run(["git", "ls-files", "-z", "-co", "--exclude-standard"], cwd=HERE,
                       capture_output=True, stdin=subprocess.DEVNULL)
    if r.returncode != 0:
        sys.exit("git ls-files failed; cannot list the source files to scan for personal data")
    return [HERE / name for name in r.stdout.decode("utf-8").split("\0") if name and (HERE / name).is_file()]


def scan(target: Path, allow_missing_forbidden: bool = False) -> None:
    forbidden = privacy_scan.load_forbidden()
    if forbidden is None and not allow_missing_forbidden:
        # load_forbidden also returns None for an empty file; either way the
        # personal-string check did not run, so do not ship.
        sys.exit("personal-string check did not run (.forbidden.local missing or empty); "
                 "create it, or pass --allow-missing-forbidden to build anyway")
    hits = privacy_scan.scan_paths([target, *published_sources()], forbidden)
    if hits:
        print("\n".join(hits))
        sys.exit("personal data found; fix before shipping")
    # Upload rules the CLI validator misses (angle brackets in a description
    # broke the Cowork upload of 0.2.0 and 0.3.0); also catches a top-level bin/.
    problems = plugin_checks.check_plugin(target)
    if problems:
        print("\n".join(problems))
        sys.exit("plugin breaks claude.ai/Cowork upload rules; fix before shipping")


def make_zip(target: Path) -> Path:
    version = json.loads((target / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))["version"]
    zpath = DIST / f"{NAME}-{version}.zip"
    if zpath.exists():
        zpath.unlink()
    with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
        for path in sorted(target.rglob("*")):
            if path.is_file():
                # .claude-plugin/ and skills/ at the zip root: the layout the
                # Cowork upload was confirmed to accept (a single top-level
                # folder is documented too, but root is the one we tested).
                # Fixed timestamp, mode and sorted order: the same files always
                # give the same zip, so the sha256 in marketplace.json is stable.
                info = zipfile.ZipInfo(path.relative_to(target).as_posix(), date_time=ZIP_DATE)
                info.compress_type = zipfile.ZIP_DEFLATED
                info.create_system = 3  # ZipInfo picks 0 on Windows, 3 elsewhere: same bytes either way
                info.external_attr = 0o644 << 16
                z.writestr(info, path.read_bytes())
    return zpath


def update_marketplace(zpath: Path, version: str, marketplace: Path = MARKETPLACE) -> tuple[str, str]:
    """Point the marketplace entry at this build: release URL for `version` and the zip's sha256."""
    sha = hashlib.sha256(zpath.read_bytes()).hexdigest()
    url = RELEASE_URL.format(version=version, name=NAME)
    data = json.loads(marketplace.read_text(encoding="utf-8"))
    entries = [p for p in data.get("plugins", []) if p.get("name") == NAME]
    if len(entries) != 1:
        sys.exit(f"{marketplace}: expected one plugin entry named {NAME}, found {len(entries)}")
    entries[0]["version"] = version
    entries[0].setdefault("source", {}).update({"url": url, "sha256": sha})
    marketplace.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return url, sha


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-cli", action="store_true", help="reuse build/cli bundles")
    ap.add_argument("--allow-missing-forbidden", action="store_true",
                    help="build even if .forbidden.local is missing (warns; personal strings go unchecked)")
    args = ap.parse_args()
    # Refuse before touching build/ or dist/, so a PC without the local list
    # never ends up with an unchecked dist folder lying around.
    if privacy_scan.load_forbidden() is None and not args.allow_missing_forbidden:
        sys.exit("personal-string check cannot run (.forbidden.local missing or empty); "
                 "create it, or pass --allow-missing-forbidden to build anyway")
    # A failed build must not leave an older zip that looks current.
    for old in DIST.glob(f"{NAME}-*.zip"):
        old.unlink()
    check_portals()
    if not args.no_cli:
        bundle_clis()
    target = assemble()
    scan(target, args.allow_missing_forbidden)
    zpath = make_zip(target)
    version = json.loads((target / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))["version"]
    url, sha = update_marketplace(zpath, version)
    print(f"marketplace.json url: {url}\nmarketplace.json sha256: {sha}")
    files = sum(1 for p in target.rglob("*") if p.is_file())
    print(f"built {target} ({files} files) -> {zpath} ({zpath.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
