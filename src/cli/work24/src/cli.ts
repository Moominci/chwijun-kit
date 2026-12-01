#!/usr/bin/env bun
// Self-contained CLI for searching Korean job postings on 고용24 (Work24, work24.go.kr).
// No external CLI framework and no runtime dependencies: runs with just `bun`.
//
// Reads only public pages (no login). robots.txt allows /wk/; keep volume low.

import { runSearch, type SearchOpts } from "./commands/search.js"
import { runDetail, type DetailOpts } from "./commands/detail.js"
import { REGIONS, regionCode } from "./helpers.js"

interface Flags {
  _: string[]
  [k: string]: string | boolean | string[]
}

function parseFlags(argv: string[]): Flags {
  const flags: Flags = { _: [] }
  const alias: Record<string, string> = { q: "query", l: "location", n: "limit" }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a.startsWith("--") || a.startsWith("-")) {
      const key = alias[a.replace(/^-+/, "")] ?? a.replace(/^-+/, "")
      const next = argv[i + 1]
      if (next === undefined || next.startsWith("-")) {
        flags[key] = true
      } else {
        flags[key] = next
        i++
      }
    } else {
      ;(flags._ as string[]).push(a)
    }
  }
  return flags
}

const HELP = `work24-cli - 고용24(Work24) 채용정보 검색

USAGE
  bun run src/cli.ts search [-q "<검색어>"] [-l <지역>] [flags]
  bun run src/cli.ts detail <wantedAuthNo|url> [--format json|plain]

SEARCH FLAGS
  --query, -q <text>      검색어 (직종, 기술, 회사명). 띄어쓰기=AND, | =OR.
  --location, -l <지역>   지역 이름 또는 5자리 코드: ${Object.keys(REGIONS).join(", ")}
                          (전남, 광주는 전남광주로 처리). 기본: 전국.
  --jobage <days>         최근 N일 안에 등록된 공고만. 기본: 전체.
  --page <n>              1부터 시작하는 쪽 번호 (쪽당 10건). 기본 1.
  --limit, -n <n>         출력 건수 제한 (클라이언트 쪽).
  --format <fmt>          json (기본) | table | plain.

EXAMPLES
  bun run src/cli.ts search -q "데이터 분석" -l 서울 --limit 5 --format table
  bun run src/cli.ts search -q 사무 -l 경기 --jobage 7
  bun run src/cli.ts detail KF00000000000000 --format plain

Public pages only; keep volume low.
`

const KNOWN_FLAGS: Record<string, Set<string>> = {
  search: new Set(["location", "query", "jobage", "page", "limit", "format", "help", "h"]),
  detail: new Set(["format", "help", "h"]),
}

function fail(error: string, code: string): number {
  process.stderr.write(JSON.stringify({ error, code }) + "\n")
  return 1
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2)
  const flags = parseFlags(argv)
  const cmd = (flags._ as string[])[0]

  if (!cmd || flags.help || flags.h) {
    process.stdout.write(HELP)
    return cmd ? 0 : 1
  }

  // Unknown flags are errors, never silently dropped (a dropped filter changes results).
  const knownFlags = KNOWN_FLAGS[cmd]
  if (knownFlags) {
    for (const key of Object.keys(flags)) {
      if (key === "_" || knownFlags.has(key)) continue
      return fail(
        `unknown flag --${key} for '${cmd}' - flags are never silently ignored; see --help for the supported flags`,
        "UNKNOWN_FLAG",
      )
    }
  }

  if (cmd === "search") {
    let location: string | undefined
    if (flags.location !== undefined) {
      if (typeof flags.location !== "string" || !regionCode(flags.location)) {
        return fail(
          `--location must be a Korean region name (${Object.keys(REGIONS).join(", ")}) or a 5-digit region code, got "${flags.location}"`,
          "BAD_ARG",
        )
      }
      location = flags.location
    }
    if (flags.query !== undefined && (typeof flags.query !== "string" || !flags.query.trim())) {
      return fail("--query requires a non-empty value", "BAD_ARG")
    }
    const fmt = flags.format !== undefined ? String(flags.format) : "json"
    if (!["json", "table", "plain"].includes(fmt)) {
      return fail(`--format must be one of json|table|plain, got "${fmt}"`, "BAD_ARG")
    }

    const intFlag = (name: string): number | null | undefined => {
      const raw = flags[name]
      if (raw === undefined) return undefined
      const val = typeof raw === "string" ? Number(raw.trim()) : NaN
      if (!Number.isInteger(val) || val < 1) {
        fail(`--${name} must be a whole number of at least 1, got "${raw}"`, "BAD_ARG")
        return null
      }
      return val
    }
    const jobage = intFlag("jobage")
    if (jobage === null) return 1
    const page = intFlag("page")
    if (page === null) return 1
    const limit = intFlag("limit")
    if (limit === null) return 1

    const opts: SearchOpts = {
      query: typeof flags.query === "string" ? flags.query.trim() : undefined,
      location,
      jobage: jobage ?? 9999,
      page: page ?? 1,
      limit,
      format: fmt as SearchOpts["format"],
    }
    return runSearch(opts)
  }

  if (cmd === "detail") {
    const id = (flags._ as string[])[1]
    if (!id) return fail("detail requires a <wantedAuthNo|url>", "NO_ID")
    const fmt = flags.format !== undefined ? String(flags.format) : "json"
    if (!["json", "plain"].includes(fmt)) {
      return fail(`--format must be one of json|plain, got "${fmt}"`, "BAD_ARG")
    }
    const opts: DetailOpts = { id, format: fmt as DetailOpts["format"] }
    return runDetail(opts)
  }

  return fail(`Unknown command "${cmd}"`, "BAD_CMD")
}

main()
  .then((code) => {
    process.exitCode = code // not process.exit(): that drops stdout still queued for a pipe (output over 64 KB)
  })
  .catch((e) => {
    process.stderr.write(
      JSON.stringify({ error: e instanceof Error ? e.message : String(e), code: "INTERNAL_ERROR" }) + "\n",
    )
    process.exitCode = 1
  })
