#!/usr/bin/env python3
"""Count characters the way Korean application forms do (자기소개서 글자수).

Korean application portals cap each 자기소개서 answer by one of three rules,
and the posting rarely says which counter its form uses:

  * 공백 포함 - every character, spaces and line breaks included
  * 공백 제외 - spaces, tabs and line breaks removed
  * bytes     - either UTF-8 bytes (a Hangul syllable is 3) or the older
                "한글 2바이트" rule that EUC-KR era forms still apply
                (any non-ASCII character is 2, ASCII is 1)

`08-application-forms.md` says to count programmatically, never estimate:
over-limit text is truncated mid-sentence, or the form refuses to submit
minutes before a deadline. This tool reports all four counts at once.

A file can hold several answers. Each block starts at a heading line beginning
with `##` (not `###`); the heading is the label and is not counted. Text before
the first heading (a title line) is not an answer and is skipped. Lines that
start with `>` (NOTE TO SELF) and `<!-- -->` comments are notes the candidate
does not paste, so they are not counted either.

A heading names its own limit in a parenthesis or bracket at the END of the
line - only there, so a number inside the question ("3자 협업", "2가지 경험")
is never read as a limit:

  ## 1. 지원 동기 (공백 포함 700자)        -> 700, 공백 포함
  ## 2. 직무 역량 [500자, 공백 제외]       -> 500, 공백 제외
  ## 3. 포부 (최소 300자, 최대 1,000자)    -> 1000 (the largest number is the cap)
  ## 4. 경험 (한글 2바이트 기준 1000 bytes) -> 1000, 한글 2바이트
  ## 5. 경험 (UTF-8 1500 bytes)            -> 1500, UTF-8 bytes

A heading that looks like it names a limit but cannot be read ("(공백 포함)",
"지원 동기 700자 이내", "(700자) (필수)", "(공백 포함 700자, 공백 제외 500자)")
is an error (exit 2), never "no limit": a silent pass is read downstream as
"fits". A question that really has no limit can end in "(제한 없음)".

A byte limit counts Hangul as 2 bytes unless the parenthesis says UTF-8 (or
3바이트), because that is what Korean portals with byte limits use.
`--limit` applies one limit to every block that names none.

An answer under 90% of its limit is reported as short (부족). It does not
fail the run: padding an answer to reach a ratio is worse than a short one.

Usage:
  python3 char_count.py answers.txt
  python3 char_count.py answers.txt --limit 700 --mode without-spaces
  python3 char_count.py --text "지원 동기를 적어 주세요"
  python3 char_count.py answers.txt --format json

Exit 0 when every checked block fits its limit (or nothing was checked),
1 when a block is over its limit, 2 on a usage or input error.
"""
import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path

MODES = ("with-spaces", "without-spaces", "bytes-utf8", "bytes-2")
LABELS = {
    "with-spaces": "공백 포함",
    "without-spaces": "공백 제외",
    "bytes-utf8": "UTF-8 bytes",
    "bytes-2": "한글 2바이트",
}

# Fill floor below which an answer is reported as short, kept in integers so
# 700 * 0.9 cannot round to 630.0000000000001.
SHORT_NUM, SHORT_DEN = 9, 10

HEADING = re.compile(r"^##(?!#)\s*(.*)$")
TRAILING_GROUP = re.compile(r"(?:\(([^()]*)\)|\[([^\[\]]*)\])\s*$")
ANY_GROUP = re.compile(r"\(([^()]*)\)|\[([^\[\]]*)\]")
NUMBER_WITH_UNIT = re.compile(r"(\d[\d,]*)\s*(자|글자|bytes?|byte|바이트)", re.IGNORECASE)
NO_SPACES = re.compile(r"(공백|띄어쓰기)\s*(제외|미포함|불포함)")
WITH_SPACES = re.compile(r"(공백|띄어쓰기)\s*포함")
# Something in a trailing group that only a limit would say. "(자유 양식)",
# "(2가지)" or "(공백기 포함)" is not a limit; "(공백 포함)", "(글자수 700)"
# or "(한글 2바이트 기준)" is one this cannot read. "(제한 없음)" is the way
# to mark a question that really has none.
LIMIT_HINT = re.compile(
    r"\d\s*(자|글자|bytes?|바이트)|(공백|띄어쓰기)\s*(포함|제외|미포함|불포함)"
    r"|글자\s*수|최대|제한(?!\s*없)|utf|바이트|bytes?|char",
    re.IGNORECASE,
)
FIX_HINT = "예: (공백 포함 700자). 제한이 정말 없으면 제목 끝에 (제한 없음)을 붙이세요"
# A limit written at the end of the heading without brackets.
BARE_LIMIT = re.compile(r"\d[\d,]*\s*(자|글자|bytes?|바이트)\s*(이내|이하|내외|미만)?\s*$", re.IGNORECASE)
COMMENT = re.compile(r"<!--.*?-->", re.DOTALL)
# A comment alone on its line(s) takes the line with it, so it leaves no blank
# line behind to inflate the count. The body may not cross a `-->`, or a
# comment followed by text would swallow everything up to a later comment.
COMMENT_LINE = re.compile(r"^[ \t]*<!--(?:(?!-->).)*-->[ \t]*(?:\r?\n|\Z)", re.DOTALL | re.MULTILINE)


class LimitError(ValueError):
    """A heading carries something that looks like a limit but cannot be read."""


def counts(text: str) -> dict:
    """All four counts for one block of text (NFC-normalized first)."""
    text = unicodedata.normalize("NFC", text)
    return {
        "with-spaces": len(text),
        "without-spaces": len(re.sub(r"\s", "", text)),
        "bytes-utf8": len(text.encode("utf-8")),
        "bytes-2": sum(1 if ord(ch) < 128 else 2 for ch in text),
    }


def limit_from_heading(heading: str):
    """(limit, mode) named in the heading's trailing group, or (None, None).

    Raises LimitError when the heading names a limit this cannot read."""
    # NFKC turns full-width （700자） into ASCII brackets; a trailing `*` is a
    # required-field marker copied from the form.
    text = unicodedata.normalize("NFKC", heading).rstrip().rstrip("*").rstrip()
    group = TRAILING_GROUP.search(text)
    note = "" if group is None else (group.group(1) if group.group(1) is not None else group.group(2))
    found = [(int(n.replace(",", "")), unit.lower()) for n, unit in NUMBER_WITH_UNIT.findall(note)]
    # "한글 2바이트 기준" / "3바이트" describe the counting rule, not the cap.
    caps = [(n, unit) for n, unit in found if not (unit == "바이트" and n <= 3)]
    if not caps:
        if group is None and BARE_LIMIT.search(text):
            raise LimitError(f"제한을 괄호 없이 적음: {heading!r} ({FIX_HINT})")
        if LIMIT_HINT.search(note):
            raise LimitError(f"제한 숫자를 읽지 못함: {heading!r} ({FIX_HINT})")
        # "(700자) (필수)": a limit followed by another group is still a limit.
        earlier = text if group is None else text[: group.start()]
        for other in ANY_GROUP.finditer(earlier):
            if NUMBER_WITH_UNIT.search(other.group(0)):
                raise LimitError(f"제한이 제목 끝에 있지 않음: {heading!r} (제한 괄호를 맨 끝으로 옮기세요)")
        return None, None
    is_bytes = [unit.startswith("byte") or unit == "바이트" for _, unit in caps]
    if (WITH_SPACES.search(note) and NO_SPACES.search(note)) or len(set(is_bytes)) > 1:
        # "(공백 포함 700자, 공백 제외 500자)" holds two caps; checking the larger
        # number against either rule would pass an answer the form rejects.
        raise LimitError(f"제한이 두 기준으로 적힘: {heading!r} (블록을 기준별로 따로 재거나, --limit/--mode로 하나씩 확인하세요)")
    limit, unit = max(caps)
    if limit <= 0:
        raise LimitError(f"제한은 1 이상이어야 함: {heading!r}")
    if unit.startswith("byte") or unit == "바이트":
        utf8 = "utf" in note.lower() or re.search(r"3\s*바이트", note)
        mode = "bytes-utf8" if utf8 else "bytes-2"
    elif NO_SPACES.search(note):
        mode = "without-spaces"
    else:
        mode = "with-spaces"
    return limit, mode


# Stands in for a removed comment until blocks are split, so each block can
# say how many notes it dropped. NUL never occurs in a pasted answer.
REMOVED = "\x00"


def mark_comments(text: str) -> str:
    """Replace comments with REMOVED before blocks are split, so a `##` line
    inside a commented-out draft never starts a block."""
    return COMMENT.sub(REMOVED, COMMENT_LINE.sub(REMOVED + "\n", text))


def clean_body(body: str):
    """(text a candidate would paste, number of notes and comments removed)."""
    kept, removed = [], 0
    for line in body.splitlines():
        if line.lstrip().startswith(">"):
            removed += 1
            continue
        if line and not line.strip(REMOVED + " \t"):
            removed += line.count(REMOVED)
            continue
        removed += line.count(REMOVED)
        kept.append(line.replace(REMOVED, ""))
    return "\n".join(kept), removed


def split_blocks(text: str):
    """[(label, body, notes removed)] - one block per `##` heading, or the whole text.

    Text before the first heading is dropped when headings exist: it is a
    title or note, not an answer, and counting it would be noise."""
    blocks, label, lines = [], None, []
    for line in text.splitlines():
        match = HEADING.match(line)
        if match:
            if label is not None:
                blocks.append((label, "\n".join(lines)))
            label, lines = match.group(1).strip(), []
        else:
            lines.append(line)
    if label is not None:
        blocks.append((label, "\n".join(lines)))
    else:
        blocks.append((None, "\n".join(lines)))
    cleaned = []
    for label, body in blocks:
        text, removed = clean_body(body)
        cleaned.append((label, text.strip(), removed))
    return cleaned


def short_floor(limit: int) -> int:
    """Smallest count that clears the fill floor (ceil of limit * 9/10)."""
    return -(-limit * SHORT_NUM // SHORT_DEN)


def analyse(text: str, limit=None, mode="with-spaces"):
    # NFC before parsing: in a decomposed (macOS NFD) file the 자/바이트/공백
    # of a limit are jamo sequences that no pattern matches.
    text = mark_comments(unicodedata.normalize("NFC", text))
    results = []
    for index, (label, body, notes) in enumerate(split_blocks(text), start=1):
        if label is not None:
            label = label.replace(REMOVED, "").strip()
        block_limit, block_mode = limit_from_heading(label or "")
        if block_limit is None and limit is not None:
            block_limit, block_mode = limit, mode
        entry = {"block": index, "label": label, "counts": counts(body), "notes": notes}
        if block_limit is not None:
            used = entry["counts"][block_mode]
            over = used > block_limit
            warnings = []
            # A <textarea> submits CRLF, so a form that counts on the server
            # sees every line break twice.
            newlines = body.count("\n")
            if block_mode != "without-spaces" and not over and used + newlines > block_limit:
                warnings.append(f"줄바꿈을 2자로 세는 사이트라면 {used + newlines}로 초과")
            if block_mode == "bytes-2" and not over and entry["counts"]["bytes-utf8"] > block_limit:
                warnings.append(f"한글을 3바이트(UTF-8)로 세는 사이트라면 {entry['counts']['bytes-utf8']}로 초과")
            entry.update(
                limit=block_limit,
                mode=block_mode,
                over=over,
                remaining=block_limit - used,
                empty=used == 0,
                short=0 < used < short_floor(block_limit),
                warnings=warnings,
            )
        results.append(entry)
    return results


def render_table(results) -> str:
    lines = []
    for entry in results:
        title = entry["label"] or "(본문)"
        c = entry["counts"]
        lines.append(f"[{entry['block']}] {title}")
        lines.append(
            "    "
            + " | ".join(f"{LABELS[m]} {c[m]}" for m in MODES)
        )
        if "limit" in entry:
            if entry["over"]:
                verdict = "초과"
            elif entry["empty"]:
                verdict = "비어 있음"
            elif entry["short"]:
                verdict = "통과, 부족 (90% 미만)"
            else:
                verdict = "통과"
            used = entry["limit"] - entry["remaining"]
            lines.append(
                f"    제한 {LABELS[entry['mode']]} {entry['limit']}자 -> {verdict} "
                f"(남은 글자 {entry['remaining']}, {used * 100 // entry['limit']}%)"
            )
            lines.extend(f"    ! {warning}" for warning in entry["warnings"])
        if entry["notes"]:
            lines.append(f"    ! 메모·주석 {entry['notes']}곳은 세지 않음: 붙여넣기 전에 지우세요")
    return "\n".join(lines)


def force_utf8_output():
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)  # absent on a StringIO under test
        if reconfigure:
            reconfigure(encoding="utf-8")


def main(argv=None) -> int:
    force_utf8_output()
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    source = ap.add_mutually_exclusive_group(required=True)
    source.add_argument("path", nargs="?", help="UTF-8 text file, or - for stdin")
    source.add_argument("--text", help="count this string instead of a file")
    ap.add_argument("--limit", type=int, help="limit for blocks whose heading names none")
    ap.add_argument("--mode", choices=MODES, default="with-spaces", help="counter used with --limit")
    ap.add_argument("--format", choices=("table", "json"), default="table")
    args = ap.parse_args(argv)

    if args.limit is not None and args.limit <= 0:
        ap.error("--limit must be a positive integer")
    if args.text is not None:
        text = args.text
    elif args.path == "-":
        text = sys.stdin.read()
    else:
        try:
            text = Path(args.path).read_text(encoding="utf-8-sig")
        except (OSError, UnicodeDecodeError) as exc:
            print(f"char_count: cannot read {args.path}: {exc}", file=sys.stderr)
            return 2

    try:
        results = analyse(text, args.limit, args.mode)
    except LimitError as exc:
        print(f"char_count: {exc}", file=sys.stderr)
        return 2
    if args.format == "json":
        print(json.dumps({"blocks": results}, ensure_ascii=False, indent=2))
    else:
        print(render_table(results))
    return 1 if any(entry.get("over") for entry in results) else 0


if __name__ == "__main__":
    sys.exit(main())
