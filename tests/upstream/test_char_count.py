"""tools/char_count.py: Korean 자기소개서 character counts and per-answer limits."""
import json
import os
import subprocess
import sys
import unicodedata
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "tools"))

import char_count  # noqa: E402


def run(*argv, env_extra=None):
    env = dict(os.environ, **(env_extra or {}))
    return subprocess.run(
        [sys.executable, str(REPO / "tools" / "char_count.py"), *argv],
        capture_output=True,
        env=env,
    )


class Counts(unittest.TestCase):
    def test_four_counters(self):
        c = char_count.counts("가나 다\nAB")
        self.assertEqual(c["with-spaces"], 7)
        self.assertEqual(c["without-spaces"], 5)
        self.assertEqual(c["bytes-utf8"], 3 * 3 + 2 + 2)
        self.assertEqual(c["bytes-2"], 3 * 2 + 2 + 2)

    def test_decomposed_hangul_counts_as_composed(self):
        # NFD 한 = 3 jamo code points; forms count it as one syllable.
        self.assertEqual(char_count.counts("한")["with-spaces"], 1)


class HeadingLimits(unittest.TestCase):
    def test_limit_and_mode_from_heading(self):
        self.assertEqual(char_count.limit_from_heading("1. 지원 동기 (공백 포함 700자)"), (700, "with-spaces"))
        self.assertEqual(char_count.limit_from_heading("2. 역량 (공백 제외 500자)"), (500, "without-spaces"))
        self.assertEqual(char_count.limit_from_heading("3. 포부 (1,000 bytes)"), (1000, "bytes-2"))
        self.assertEqual(char_count.limit_from_heading("4. 성장 과정"), (None, None))

    def test_range_takes_the_cap(self):
        self.assertEqual(char_count.limit_from_heading("포부 (700자 이상 1000자 이하)"), (1000, "with-spaces"))
        self.assertEqual(char_count.limit_from_heading("포부 (최소 300자, 최대 700자)"), (700, "with-spaces"))

    def test_byte_rule_words_are_not_the_cap(self):
        self.assertEqual(char_count.limit_from_heading("경험 (한글 2바이트 기준 1000 bytes)"), (1000, "bytes-2"))
        self.assertEqual(char_count.limit_from_heading("경험 (한글 3바이트 1000byte)"), (1000, "bytes-utf8"))
        self.assertEqual(char_count.limit_from_heading("경험 (UTF-8 1500 bytes)"), (1500, "bytes-utf8"))

    def test_numbers_in_the_question_are_ignored(self):
        self.assertEqual(char_count.limit_from_heading("3자 협업 경험을 2가지 쓰시오"), (None, None))
        self.assertEqual(char_count.limit_from_heading("3자 협업 경험 (공백 포함 800자)"), (800, "with-spaces"))

    def test_heading_variants(self):
        text = "자기소개서 - 예시전자\n##1. 동기 (5자)\n가나다\n### 메모\n라마\n"
        results = char_count.analyse(text)
        self.assertEqual([r["label"] for r in results], ["1. 동기 (5자)"])
        self.assertEqual(results[0]["counts"]["with-spaces"], len("가나다\n### 메모\n라마"))

    def test_blocks_checked_against_their_own_limits(self):
        text = "## 1. 동기 (공백 포함 5자)\n가나다라마바\n## 2. 역량 (공백 제외 5자)\n가 나 다 라 마\n"
        results = char_count.analyse(text)
        self.assertEqual([r["over"] for r in results], [True, False])
        self.assertEqual(results[0]["remaining"], -1)

    def test_global_limit_only_where_heading_names_none(self):
        text = "## 1. 동기 (공백 포함 100자)\n가나다\n## 2. 역량\n가나다\n"
        results = char_count.analyse(text, limit=2, mode="with-spaces")
        self.assertEqual([r["limit"] for r in results], [100, 2])
        self.assertEqual([r["over"] for r in results], [False, True])

    def test_text_without_headings_is_one_block(self):
        results = char_count.analyse("가나다\n라마")
        self.assertEqual(len(results), 1)
        self.assertIsNone(results[0]["label"])

    def test_bracket_limit_is_read(self):
        self.assertEqual(char_count.limit_from_heading("포부 [500자 공백제외]"), (500, "without-spaces"))
        self.assertEqual(char_count.limit_from_heading("포부 [700자, 공백포함]"), (700, "with-spaces"))
        self.assertEqual(char_count.limit_from_heading("포부 (1,000자 이내, 공백 미포함)"), (1000, "without-spaces"))
        self.assertEqual(char_count.limit_from_heading("포부 [띄어쓰기 불포함 300자]"), (300, "without-spaces"))

    def test_unreadable_limit_is_an_error_not_no_limit(self):
        for heading in ("동기 (공백 포함)", "동기 (한글 2바이트 기준)", "동기 700자 이내", "동기 [0자]"):
            with self.assertRaises(char_count.LimitError, msg=heading):
                char_count.limit_from_heading(heading)

    def test_more_unreadable_limits_are_errors(self):
        for heading in ("동기 (700자) (필수)", "동기 (글자수 700)", "동기 (최대 700)", "동기 (UTF-8 기준)", "동기 (500 chars)"):
            with self.assertRaises(char_count.LimitError, msg=heading):
                char_count.limit_from_heading(heading)

    def test_two_rules_in_one_heading_is_an_error(self):
        for heading in ("동기 (공백 포함 700자, 공백 제외 500자)", "동기 (공백 포함 700자/1400 bytes)"):
            with self.assertRaises(char_count.LimitError, msg=heading):
                char_count.limit_from_heading(heading)

    def test_full_width_brackets_and_required_marker(self):
        self.assertEqual(char_count.limit_from_heading("동기 （700자）"), (700, "with-spaces"))
        self.assertEqual(char_count.limit_from_heading("동기 (공백 제외 500자) *"), (500, "without-spaces"))

    def test_groups_that_are_not_limits_stay_unlimited(self):
        self.assertEqual(char_count.limit_from_heading("자기소개 (자유 양식)"), (None, None))
        self.assertEqual(char_count.limit_from_heading("경험 (2가지)"), (None, None))
        self.assertEqual(char_count.limit_from_heading("3자 협업 경험"), (None, None))
        self.assertEqual(char_count.limit_from_heading("경력 (공백기 포함)"), (None, None))
        self.assertEqual(char_count.limit_from_heading("경력 공백 사유 (공백 포함) (제한 없음)"), (None, None))

    def test_heading_inside_a_comment_is_not_a_block(self):
        text = "## A (100자)\n본문\n<!--\n## B (5자)\n옛 초안\n-->\n끝\n"
        results = char_count.analyse(text)
        self.assertEqual([r["label"] for r in results], ["A (100자)"])
        self.assertEqual(results[0]["counts"]["with-spaces"], len("본문\n끝"))
        self.assertEqual(results[0]["notes"], 1)

    def test_notes_and_comments_are_not_counted(self):
        text = (
            "## 1. 동기 (공백 포함 100자)\n가나다\n> NOTE TO SELF: 붙여넣지 않음\n"
            "<!-- 주석 -->\n라마 <!-- 인라인 --> 바\n"
        )
        results = char_count.analyse(text)
        self.assertEqual(results[0]["counts"]["with-spaces"], len("가나다\n라마  바"))
        self.assertEqual(results[0]["notes"], 3)
        self.assertIn("메모·주석 3곳", char_count.render_table(results))

    def test_decomposed_heading_limit_is_read(self):
        heading = unicodedata.normalize("NFD", "## 1. 동기 (공백 제외 50자)\n가나다\n")
        results = char_count.analyse(heading)
        self.assertEqual((results[0]["limit"], results[0]["mode"]), (50, "without-spaces"))


class FillAndWarnings(unittest.TestCase):
    def entry(self, body, heading="동기 (공백 포함 10자)"):
        return char_count.analyse(f"## {heading}\n{body}\n")[0]

    def test_short_below_ninety_percent(self):
        self.assertTrue(self.entry("가" * 8)["short"])
        self.assertFalse(self.entry("가" * 9)["short"])
        self.assertFalse(self.entry("가" * 11)["short"])  # over, not short

    def test_ninety_percent_floor_has_no_float_error(self):
        self.assertEqual(char_count.short_floor(700), 630)
        self.assertEqual(char_count.short_floor(15), 14)

    def test_empty_answer(self):
        entry = self.entry("")
        self.assertTrue(entry["empty"])
        self.assertFalse(entry["short"])

    def test_crlf_warning_when_line_breaks_tip_it_over(self):
        entry = self.entry("가나다\n\n라마바사")  # 9 with LF, 11 with CRLF
        self.assertFalse(entry["over"])
        self.assertEqual(len(entry["warnings"]), 1)
        self.assertIn("줄바꿈", entry["warnings"][0])
        self.assertEqual(self.entry("가나다라마")["warnings"], [])

    def test_utf8_warning_on_two_byte_limit(self):
        entry = self.entry("가나다", heading="경험 (10 bytes)")  # 6 as 한글 2바이트, 9 UTF-8
        self.assertEqual(entry["warnings"], [])
        entry = self.entry("가나다라", heading="경험 (10 bytes)")  # 8 as 한글 2바이트, 12 UTF-8
        self.assertFalse(entry["over"])
        self.assertIn("UTF-8", entry["warnings"][0])

    def test_short_does_not_fail_the_run(self):
        self.assertEqual(run("--text", "가", "--limit", "700").returncode, 0)


class Cli(unittest.TestCase):
    def test_exit_codes(self):
        self.assertEqual(run("--text", "가나다", "--limit", "3").returncode, 0)
        self.assertEqual(run("--text", "가나다라", "--limit", "3").returncode, 1)
        self.assertEqual(run("--text", "가", "--limit", "0").returncode, 2)
        self.assertEqual(run("does-not-exist.txt").returncode, 2)

    def test_unreadable_limit_exits_2(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "answers.txt"
            path.write_text("## 1. 지원 동기 (공백 포함)\n가나다\n", encoding="utf-8")
            proc = run(str(path))
        self.assertEqual(proc.returncode, 2)
        self.assertIn("제한", proc.stderr.decode("utf-8"))

    def test_json_output_utf8_on_legacy_stdout(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "answers.txt"
            path.write_text("## 1. 지원 동기 (공백 포함 700자)\n저는 결제 시스템을 운영했습니다.\n", encoding="utf-8")
            proc = run(str(path), "--format", "json", env_extra={"PYTHONIOENCODING": "cp1252", "PYTHONUTF8": "0"})
        self.assertEqual(proc.returncode, 0, proc.stderr.decode("utf-8", "replace"))
        data = json.loads(proc.stdout.decode("utf-8"))
        self.assertEqual(data["blocks"][0]["label"], "1. 지원 동기 (공백 포함 700자)")
        self.assertEqual(data["blocks"][0]["counts"]["with-spaces"], len("저는 결제 시스템을 운영했습니다."))


if __name__ == "__main__":
    unittest.main()
