#!/usr/bin/env python3
"""Upload rules that `claude plugin validate --strict` does not check.

Claude Cowork / claude.ai reject a plugin whose skill frontmatter breaks the
Agent Skills rules, with only a generic "validation failed" message. 0.2.0 and
0.3.0 both failed on an angle-bracket placeholder (`<회사>_<직무>`) in a skill
description, so the build checks these before zipping:

- skill `name`: lowercase letters, digits and single hyphens, at most 64
  characters, equal to its folder name, without "anthropic" or "claude";
- skill frontmatter keys: only the Agent Skills set (name, description,
  license, allowed-tools, metadata, compatibility), as Anthropic's
  skill-creator validator enforces;
- skill and agent `description`: present, at most 1024 characters;
- no `<` or `>` in any frontmatter value (read as XML tags);
- agent `name`: same character rule (the reserved words are a skill rule);
- plugin.json `name`: same character rule, not starting with "claude-" or
  "anthropic-";
- no top-level bin/ (claude.ai and Cowork refuse to install it).

Sources: platform.claude.com/docs/en/agents-and-tools/agent-skills/overview,
code.claude.com/docs/en/plugins-reference, claude.com/docs/plugins/platform-support.

    python3 scripts/plugin_checks.py [plugin_dir]     # default: plugin/
"""
import json
import re
import sys
from pathlib import Path

try:
    import yaml
except ImportError:  # build-time only; the plugin itself never needs it
    sys.exit("scripts/plugin_checks.py needs PyYAML: python3 -m pip install pyyaml")

NAME = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
FRONTMATTER = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|\Z)", re.S)
SKILL_KEYS = {"name", "description", "license", "allowed-tools", "metadata", "compatibility"}


def frontmatter(path: Path) -> dict:
    m = FRONTMATTER.match(path.read_text(encoding="utf-8-sig"))  # a BOM is tolerated
    if not m:
        raise ValueError("no YAML frontmatter")
    data = yaml.safe_load(m.group(1))
    if not isinstance(data, dict):
        raise ValueError("frontmatter is not a mapping")
    return data


def _check_name(name, where: str, reserved: bool = True) -> list:
    if name is None:
        return [f"{where}: name is missing"]
    if not isinstance(name, str) or not name:
        return [f"{where}: name must be a non-empty string (got {type(name).__name__})"]
    out = []
    if len(name) > 64 or not NAME.match(name):
        out.append(f"{where}: name {name!r} must be lowercase letters, digits and hyphens, at most 64 characters")
    if reserved and ("anthropic" in name or "claude" in name):
        out.append(f"{where}: name {name!r} contains a reserved word")
    return out


def _check_description(desc, where: str) -> list:
    if not isinstance(desc, str) or not desc.strip():
        return [f"{where}: description is missing"]
    out = []
    if len(desc) > 1024:
        out.append(f"{where}: description has {len(desc)} characters (max 1024)")
    return out


def _check_brackets(fm: dict, where: str) -> list:
    """Every string in the frontmatter, nested ones too: no `<` or `>`."""
    out = []

    def walk(value, key):
        if isinstance(value, str):
            bad = sorted(set(re.findall(r"[<>]", value)))
            if bad:
                snippet = re.search(r".{0,20}[<>].{0,20}", value.replace("\n", " ")).group(0)
                out.append(f"{where}: {key} contains {' '.join(bad)} (upload reads it as an XML tag): ...{snippet}...")
        elif isinstance(value, dict):
            for k, v in value.items():
                walk(v, f"{key}.{k}")
        elif isinstance(value, list):
            for v in value:
                walk(v, key)

    for k, v in fm.items():
        walk(v, str(k))
    return out


def check_plugin(root: Path) -> list:
    """Return a list of problems; empty means the plugin passes."""
    root = Path(root)
    problems = []
    manifest = root / ".claude-plugin" / "plugin.json"
    try:
        pname = json.loads(manifest.read_text(encoding="utf-8")).get("name")
    except (OSError, ValueError) as exc:
        problems.append(f"{manifest}: {exc}")
    else:
        problems += _check_name(pname, "plugin.json")
        if isinstance(pname, str) and pname.startswith(("claude-", "anthropic-")):
            problems.append(f"plugin.json: name {pname!r} uses a reserved prefix")
    for skill in sorted((root / "skills").glob("*/SKILL.md")):
        where = skill.relative_to(root).as_posix()
        try:
            fm = frontmatter(skill)
        except (ValueError, yaml.YAMLError) as exc:
            problems.append(f"{where}: {exc}")
            continue
        problems += _check_name(fm.get("name"), where)
        if isinstance(fm.get("name"), str) and fm["name"] != skill.parent.name:
            problems.append(f"{where}: name {fm['name']!r} differs from its folder {skill.parent.name!r}")
        extra = sorted(str(k) for k in fm if k not in SKILL_KEYS)
        if extra:
            problems.append(f"{where}: frontmatter keys {', '.join(extra)} are outside the Agent Skills set")
        problems += _check_description(fm.get("description"), where)
        problems += _check_brackets(fm, where)
    for agent in sorted((root / "agents").glob("*.md")):
        where = agent.relative_to(root).as_posix()
        try:
            fm = frontmatter(agent)
        except (ValueError, yaml.YAMLError) as exc:
            problems.append(f"{where}: {exc}")
            continue
        problems += _check_name(fm.get("name"), where, reserved=False)
        problems += _check_description(fm.get("description"), where)
        problems += _check_brackets(fm, where)
    if (root / "bin").is_dir():
        problems.append("bin/: a top-level bin/ stops claude.ai and Cowork from installing the plugin")
    return problems


def main(argv) -> int:
    root = Path(argv[0]) if argv else Path(__file__).resolve().parent.parent / "plugin"
    problems = check_plugin(root)
    if problems:
        print("\n".join(problems))
        print(f"{len(problems)} problem(s)", file=sys.stderr)
        return 1
    print("plugin checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
