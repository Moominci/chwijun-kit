"""scripts/plugin_checks.py: upload rules the CLI validator misses."""
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "scripts"))
import plugin_checks  # noqa: E402


def skill(name, description, folder=None):
    return folder or name, f"---\nname: {name}\ndescription: >\n  {description}\n---\n\nbody <ok> here\n"


class PluginChecks(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, ignore_errors=True)
        (self.root / ".claude-plugin").mkdir()
        (self.root / ".claude-plugin" / "plugin.json").write_text(
            json.dumps({"name": "chwijun-kit", "version": "0.0.0"}), encoding="utf-8")
        (self.root / "agents").mkdir()
        self.add_skill(*skill("outcome", "지원 결과를 applications/{회사}_{직무}/outcome.md에 기록한다."))

    def add_skill(self, folder, text):
        d = self.root / "skills" / folder
        d.mkdir(parents=True, exist_ok=True)
        (d / "SKILL.md").write_text(text, encoding="utf-8")

    def test_clean_plugin_passes(self):
        self.assertEqual(plugin_checks.check_plugin(self.root), [])

    def test_the_real_plugin_passes(self):
        self.assertEqual(plugin_checks.check_plugin(ROOT / "plugin"), [])

    def test_angle_brackets_in_a_skill_description_fail(self):
        # The 0.2.0 / 0.3.0 Cowork upload failure, verbatim.
        self.add_skill(*skill("outcome", "job_search_tracker.csv와 applications/<회사>_<직무>/outcome.md에 기록"))
        problems = plugin_checks.check_plugin(self.root)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn("skills/outcome/SKILL.md", problems[0])
        self.assertIn("<회사>", problems[0])

    def test_angle_brackets_in_the_body_are_fine(self):
        # Only frontmatter is checked; the body of every fixture holds "<ok>".
        self.assertEqual(plugin_checks.check_plugin(self.root), [])

    def test_folded_scalar_indicator_is_not_a_bracket(self):
        text = "---\nname: outcome\ndescription: >-\n  plain text\n---\n"
        self.add_skill("outcome", text)
        self.assertEqual(plugin_checks.check_plugin(self.root), [])

    def test_agent_description_is_checked(self):
        (self.root / "agents" / "scorer.md").write_text(
            "---\nname: scorer\ndescription: Scores <one> posting\n---\n", encoding="utf-8")
        problems = plugin_checks.check_plugin(self.root)
        self.assertTrue(any("agents/scorer.md" in p for p in problems), problems)

    def test_name_rules(self):
        cases = {
            "Outcome": "lowercase",
            "out_come": "lowercase",
            "a" * 65: "lowercase",
            "claude-helper": "reserved",
        }
        for name, needle in cases.items():
            with self.subTest(name=name):
                self.add_skill(*skill(name, "설명", folder="x"))
                problems = plugin_checks.check_plugin(self.root)
                self.assertTrue(any(needle in p for p in problems), problems)
                shutil.rmtree(self.root / "skills" / "x")

    def test_name_must_match_folder(self):
        self.add_skill(*skill("rank", "설명", folder="ranking"))
        problems = plugin_checks.check_plugin(self.root)
        self.assertTrue(any("differs from its folder" in p for p in problems), problems)

    def test_long_or_missing_description(self):
        self.add_skill(*skill("long", "가" * 1025))
        self.add_skill("empty", "---\nname: empty\n---\n")
        problems = plugin_checks.check_plugin(self.root)
        self.assertTrue(any("max 1024" in p for p in problems), problems)
        self.assertTrue(any("skills/empty/SKILL.md: description is missing" in p for p in problems), problems)

    def test_missing_frontmatter(self):
        self.add_skill("bare", "no frontmatter\n")
        self.assertTrue(any("no YAML frontmatter" in p for p in plugin_checks.check_plugin(self.root)))

    def test_bom_and_loose_delimiters_are_read(self):
        self.add_skill("outcome", "﻿---\nname: outcome\ndescription: ok\n--- \n")
        self.assertEqual(plugin_checks.check_plugin(self.root), [])
        self.add_skill("outcome", "---\r\nname: outcome\r\ndescription: ok\r\n---")
        self.assertEqual(plugin_checks.check_plugin(self.root), [])

    def test_keys_outside_the_skill_set_fail(self):
        self.add_skill("outcome", "---\nname: outcome\ndescription: ok\nargument-hint: company\n---\n")
        problems = plugin_checks.check_plugin(self.root)
        self.assertTrue(any("argument-hint" in p and "outside" in p for p in problems), problems)

    def test_brackets_in_any_value_fail(self):
        self.add_skill("outcome", "---\nname: outcome\ndescription: ok\nmetadata:\n  hint: <url>\n---\n")
        problems = plugin_checks.check_plugin(self.root)
        self.assertTrue(any("metadata.hint contains" in p for p in problems), problems)

    def test_non_string_name_gets_one_clear_message(self):
        self.add_skill("outcome", "---\nname: yes\ndescription: ok\n---\n")
        problems = plugin_checks.check_plugin(self.root)
        self.assertEqual(problems, ["skills/outcome/SKILL.md: name must be a non-empty string (got bool)"])

    def test_agents_may_use_tools_and_reserved_words(self):
        (self.root / "agents" / "claude-helper.md").write_text(
            "---\nname: claude-helper\ndescription: helps\ntools: Read, Bash\nmodel: sonnet\n---\n",
            encoding="utf-8")
        self.assertEqual(plugin_checks.check_plugin(self.root), [])

    def test_plugin_name_and_top_level_bin(self):
        (self.root / ".claude-plugin" / "plugin.json").write_text(
            json.dumps({"name": "claude-tools"}), encoding="utf-8")
        (self.root / "bin").mkdir()
        problems = plugin_checks.check_plugin(self.root)
        self.assertTrue(any("reserved prefix" in p for p in problems), problems)
        self.assertTrue(any(p.startswith("bin/") for p in problems), problems)


if __name__ == "__main__":
    unittest.main()
